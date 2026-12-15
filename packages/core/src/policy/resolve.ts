import type { Baseline } from "../contracts/baseline.ts";
import { BASELINE_FILE } from "../contracts/baseline.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import type {
  Evaluation,
  MaxLinesPolicy,
  Plan,
  PlannedPath,
  Selection,
} from "../contracts/plan.ts";
import { batchesFor, guardedProjectPaths, packageOf } from "./batches.ts";
import { resolveDeadlines } from "./deadlines.ts";
import { delegatedScope } from "./delegates.ts";
import { sharedFacts } from "./facts.ts";
import { compileGlobs } from "./glob.ts";
import type { Matcher } from "./glob.ts";
import { localRules, packStates, rulesOn } from "./packs.ts";
import { planPath } from "./plan-path.ts";
import type { PathPlanInput, Scope } from "./plan-path.ts";
import { readScope, rewriteScope } from "./rule-scope.ts";

export interface ResolveInput extends PathPlanInput {
  /** The committed record of unfixed findings, when the repository has one. */
  readonly baseline?: Baseline | undefined;
  readonly root: string;
  readonly evaluation?: Evaluation;
  /**
   * Generated files are reserved for their keepers and explicit read-only
   * projects whose compiler listed them.
   */
  readonly generated?: ReadonlySet<string>;
  /** What the caller asked for. */
  readonly selection: Selection;
  /** The root-relative paths the selection expanded to. */
  readonly paths: readonly string[];
  /**
   * Every root-relative file in the repository. A rule pack applies where
   * one matches. Left out, there are none and no pack applies.
   */
  readonly present?: readonly string[];
}

/** A generated file: left out, with the mark that says so as the reason. */
const generatedPath = (path: string, inPackage: string): PlannedPath => ({
  package: inPackage,
  path,
  policy: [],
  skipped: {
    reason: "generated",
    source: { file: ".gitattributes", key: "linguist-generated", kind: "file" },
  },
  steps: [],
});

const isMaxLinesRuleKey = (rule: string): boolean =>
  rule === "max-lines" ||
  rule.endsWith("/max-lines") ||
  rule.endsWith("(max-lines)");

/** The record applies where a step runs. A file left out has no findings. */
const recordedFor = (
  planned: PlannedPath,
  baseline: Baseline | undefined
): PlannedPath => {
  const recorded = baseline?.entries.get(planned.path);
  if (recorded === undefined || planned.steps.length === 0) {
    return planned;
  }
  const hasCeiling =
    baseline?.ceilings?.["max-lines"] !== undefined &&
    Object.hasOwn(baseline.ceilings["max-lines"], planned.path);
  if (!hasCeiling) {
    return { ...planned, baseline: recorded };
  }
  const filtered = Object.fromEntries(
    Object.entries(recorded).filter(([rule]) => !isMaxLinesRuleKey(rule))
  );
  return Object.keys(filtered).length === 0
    ? planned
    : { ...planned, baseline: filtered };
};

/**
 * Turns a selection into a plan. Pure: it reads no files, spawns nothing and
 * gives the same plan for the same input. Every path it is given appears in
 * the plan, including the ones the config leaves out, so `explain` can say
 * why nothing runs on them.
 */
export const resolvePlan = (given: ResolveInput): Plan => {
  const rules = packStates(
    given.config,
    given.descriptors,
    given.present ?? []
  );
  const ruleWriters = new Map(
    given.descriptors.flatMap((descriptor): [string, Matcher][] => {
      const matches = rewriteScope(descriptor, rulesOn(rules, descriptor.id));
      return matches === undefined ? [] : [[descriptor.id, matches]];
    })
  );
  const ruleReaders = new Map(
    given.descriptors.flatMap((descriptor): [string, Matcher][] => {
      const matches = readScope(descriptor, rulesOn(rules, descriptor.id));
      return matches === undefined ? [] : [[descriptor.id, matches]];
    })
  );
  // A pack adapter has no work without active shipped or local rules.
  const input = {
    ...given,
    ruleReaders,
    ruleWriters,
    ...(given.present === undefined
      ? {}
      : { presentFiles: new Set(given.present) }),
    descriptors: given.descriptors.filter(
      (descriptor) =>
        descriptor.packs === undefined ||
        rulesOn(rules, descriptor.id).length > 0 ||
        (descriptor.localRules ?? []).length > 0 ||
        descriptor.foundRules !== undefined
    ),
  };
  const withPacks = new Set(
    input.descriptors.flatMap(({ id, packs }) => (packs ? [id] : []))
  );
  const scope: Scope = {
    delegated: delegatedScope(input.config),
    excluded: compileGlobs(input.config.exclude.value),
    included: compileGlobs(input.config.include.value),
    overrides: input.config.overrides.map((override) =>
      compileGlobs(override.paths)
    ),
  };
  const kept = new Set(
    input.descriptors.flatMap((descriptor) => descriptor.owns ?? [])
  );
  const paths = [...new Set(input.paths)].toSorted();
  const projects = input.descriptors.filter(
    (descriptor) => descriptor.project !== undefined
  );
  const defaultDescriptors =
    projects.length === 0
      ? input.descriptors
      : input.descriptors.map(
          ({ project: _project, ...descriptor }) => descriptor
        );
  const planned = [
    ...paths.filter((path) => kept.has(path)),
    ...paths.filter((path) => !kept.has(path)),
  ].map((path) => {
    const generated = given.generated?.has(path) === true && !kept.has(path);
    const member = projects.find(
      ({ project }) => project?.inputs.has(path) === true
    )?.project;
    if (generated && member === undefined) {
      return generatedPath(path, packageOf(path, input.packages));
    }
    // A compiler can see ignored files. That does not select them for a
    // formatter, rule pack or any other unrelated adapter.
    const onlyProject =
      generated ||
      (member !== undefined &&
        input.presentFiles?.has(path) === false &&
        !kept.has(path));
    const descriptors =
      projects.length === 0
        ? input.descriptors
        : input.descriptors.filter(({ project }) =>
            project === undefined ? !onlyProject : project.inputs.has(path)
          );
    return recordedFor(
      planPath(
        path,
        {
          ...input,
          defaultDescriptors: onlyProject ? [] : defaultDescriptors,
          descriptors,
          ...(onlyProject && member !== undefined
            ? { presentFiles: member.inputs }
            : {}),
        },
        scope
      ),
      given.baseline
    );
  });
  const batches = batchesFor(planned, input.descriptors).map((batch) =>
    withPacks.has(batch.adapter)
      ? { ...batch, rules: rulesOn(rules, batch.adapter) }
      : batch
  );
  const facts = sharedFacts(input.config, input.descriptors, batches, planned);
  const local = localRules(input.config, input.descriptors);
  const activeBatchAdapters = new Set(batches.map((batch) => batch.adapter));
  const maxLinesOwner = input.descriptors.find(
    (descriptor) =>
      descriptor.maxLines !== undefined &&
      activeBatchAdapters.has(descriptor.id)
  );
  const maxLines: MaxLinesPolicy | undefined =
    maxLinesOwner?.maxLines === undefined
      ? undefined
      : {
          ceilings: Object.entries(
            given.baseline?.ceilings?.["max-lines"] ?? {}
          )
            .filter(([, limit]) => limit > (maxLinesOwner.maxLines?.max ?? 0))
            .toSorted(([a], [b]) => a.localeCompare(b))
            .map(([file, limit]) => ({
              limit,
              path: file,
              source: {
                file: BASELINE_FILE,
                key: `ceilings.max-lines.${file}`,
                kind: "file" as const,
              },
            })),
          max: maxLinesOwner.maxLines.max,
          skipBlankLines: maxLinesOwner.maxLines.skipBlankLines,
          skipComments: maxLinesOwner.maxLines.skipComments,
          source:
            input.config.file === null
              ? { kind: "default" }
              : {
                  file: input.config.file,
                  key:
                    maxLinesOwner.table === undefined
                      ? "tools"
                      : `tools.${maxLinesOwner.table}.rules.max-lines`,
                  kind: "file",
                },
        };
  const deadlines = resolveDeadlines(
    given.config,
    given.evaluation,
    guardedProjectPaths(planned, batches),
    batches,
    input.descriptors
  );
  return {
    ...(given.baseline === undefined
      ? {}
      : {
          baseline: {
            file: given.baseline.file,
            sha256: given.baseline.sha256,
          },
        }),
    batches,
    ...(facts === undefined ? {} : { facts }),
    ...(local === undefined ? {} : { localRules: local }),
    ...(maxLines === undefined ? {} : { maxLines }),
    ...deadlines,
    root: input.root,
    ...(rules.length === 0 ? {} : { rules }),
    schemaVersion: SCHEMA_VERSION,
    selection: input.selection,
  };
};
