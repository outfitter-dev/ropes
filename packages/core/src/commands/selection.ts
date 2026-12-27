import path from "node:path";

import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { Plan, Selection } from "../contracts/plan.ts";
import type { RepoRoot } from "../contracts/root.ts";
import type { PathPlanInput } from "../policy/plan-path.ts";
import { affectedProgramAdapters, selectChanges } from "./changes.ts";
import type { Operation, ReadRequest } from "./command.ts";
import { filesUnder } from "./files.ts";
import { stagedProblem } from "./require-staged.ts";
import { select } from "./select.ts";

export interface GatheredSelection {
  readonly all: readonly string[];
  readonly candidateProgram: ReadonlySet<string>;
  readonly changed: ReadonlySet<string>;
  readonly named: readonly string[];
  readonly present: readonly string[];
  readonly selection: Selection;
}

/**
 * The files undivided engines start from. Such an engine is planned by the
 * file's own name, so a link must not be replaced by what it leads to. A
 * staged guard still follows the link, so that it can refuse one.
 */
const startedFrom = (
  { requireStaged }: ReadRequest,
  descriptors: readonly AdapterDescriptor[],
  owned: readonly string[]
): readonly string[] =>
  requireStaged === true
    ? []
    : descriptors
        .filter(({ undivided }) => undivided === true)
        .flatMap(({ owns }) => owns ?? [])
        .filter((file) => owned.includes(file));

/** Resolves either explicit paths/workspace or `--changes` into planning inputs. */
export const gatherSelection = async (
  root: RepoRoot,
  request: ReadRequest,
  owned: readonly string[],
  descriptors: readonly AdapterDescriptor[]
): Promise<Operation<GatheredSelection>> => {
  const shipsPacks = descriptors.some(({ packs }) => packs !== undefined);
  if (request.changes !== undefined) {
    if (request.paths.length > 0) {
      return {
        error: "--changes cannot be combined with explicit paths.",
        ok: false,
      };
    }
    if (request.requireStaged === true) {
      if (request.changes !== "staged") {
        return {
          error:
            "--require-staged expects --changes=staged or individual files.",
          ok: false,
        };
      }
      const error = await stagedProblem(root);
      if (error !== undefined) {
        return { error, ok: false };
      }
    }
    const diff = await selectChanges(root, request.changes);
    if (!diff.ok) {
      return diff;
    }
    const candidateProgram = affectedProgramAdapters(
      descriptors,
      diff.value.touched
    );
    const workspace =
      candidateProgram.size > 0 || shipsPacks ? await filesUnder(root, "") : [];
    // An owned file is planned even when the change removed it, as it is in a
    // workspace run. Without it, deleting every input would leave no step.
    const kept = descriptors.flatMap(({ id, owns }) =>
      candidateProgram.has(id) ? (owns ?? []) : []
    );
    const all =
      candidateProgram.size > 0
        ? [...diff.value.present, ...workspace, ...kept]
        : [...diff.value.present];
    return {
      ok: true,
      value: {
        all,
        candidateProgram,
        changed: new Set(diff.value.present),
        named: [],
        present: workspace.length > 0 ? workspace : [...diff.value.present],
        selection: diff.value.selection,
      },
    };
  }
  const selected = await select(root, request.cwd, request.paths, {
    byName: startedFrom(request, descriptors, owned),
    kept: owned,
  });
  if (!selected.ok) {
    return { error: selected.error, ok: false };
  }
  const { found: walked, named, selection } = selected.value;
  if (request.requireStaged === true) {
    if (named.length === 0 || named.length !== request.paths.length) {
      return {
        error: "--require-staged expects individual files or --changes=staged.",
        ok: false,
      };
    }
    // Ordinary selection follows links. A staged guard must verify the
    // exact index entry named by the caller, even if its target is staged.
    const alias = request.paths.find(
      (file, i) =>
        path.resolve(root.root, root.startedIn, file) !==
        path.resolve(root.root, named[i] ?? "")
    );
    if (alias !== undefined) {
      return {
        error: `Cannot verify staged file through a link: ${alias}`,
        ok: false,
      };
    }
    const error = await stagedProblem(root, named);
    if (error !== undefined) {
      return { error, ok: false };
    }
  }
  const kept = selection.kind === "workspace" ? owned : [];
  const everything = selection.kind === "workspace" || !shipsPacks;
  const there = await Promise.all(
    named.map(
      async (file) =>
        !owned.includes(file) ||
        (await Bun.file(path.join(root.root, file)).exists())
    )
  );
  const present = [
    ...named.filter((_, index) => there[index] === true),
    ...(everything ? walked : await filesUnder(root, "")),
  ];
  return {
    ok: true,
    value: {
      all: [...named, ...walked, ...kept],
      candidateProgram: new Set(),
      changed: new Set(),
      named,
      present,
      selection,
    },
  };
};

export const reconcileExpandedSelection = async (
  initialPlan: Plan,
  selection: Selection,
  diffFocus: PathPlanInput["diffFocus"],
  changed: ReadonlySet<string>,
  replan: (
    paths: readonly string[],
    focus: PathPlanInput["diffFocus"],
    nextSelection: Selection
  ) => Promise<Plan>
): Promise<Plan> => {
  if (selection.kind !== "changes" || diffFocus === undefined) {
    return initialPlan;
  }
  const settledExpanded = [
    ...new Set(
      initialPlan.batches
        .map((batch) => batch.adapter)
        .filter((id) => diffFocus.expandedAdapters.has(id))
    ),
  ].toSorted();
  const prevExpanded = selection.expandedAdapters ?? [];
  const same =
    settledExpanded.length === prevExpanded.length &&
    settledExpanded.every((id, idx) => id === prevExpanded[idx]);
  if (same) {
    return initialPlan;
  }
  const nextSelection: Selection = {
    ...selection,
    ...(settledExpanded.length === 0
      ? { expandedAdapters: undefined }
      : { expandedAdapters: settledExpanded }),
  };
  const prunedPaths = initialPlan.paths
    .filter(
      (entry) => diffFocus.changed.has(entry.path) || entry.steps.length > 0
    )
    .map((entry) => entry.path);
  const nextFocus: PathPlanInput["diffFocus"] =
    settledExpanded.length === 0
      ? undefined
      : { changed, expandedAdapters: new Set(settledExpanded) };
  return await replan(prunedPaths, nextFocus, nextSelection);
};
