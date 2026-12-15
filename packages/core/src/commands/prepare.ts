import type { Adapter, AdapterDescriptor } from "../adapters/adapter.ts";
import { readPins } from "../adapters/pins.ts";
import type { Pins, PinsResult } from "../adapters/pins.ts";
import { loadConfig } from "../config/load.ts";
import { discoverRoot, toRootRelative } from "../config/root.ts";
import type { RopesConfig, ToolTables } from "../contracts/config.ts";
import type { Protected } from "../contracts/delegation.ts";
import type { EditorSettings } from "../contracts/editor.ts";
import type { InstallSettings } from "../contracts/install.ts";
import type { Plan, Selection } from "../contracts/plan.ts";
import type { RiggingSettings } from "../contracts/rigging.ts";
import type { RepoRoot } from "../contracts/root.ts";
import type { PackageTarget } from "../contracts/targets.ts";
import type { TerminologySettings } from "../contracts/terminology.ts";
import type { PathPlanInput } from "../policy/plan-path.ts";
import { resolvePlan } from "../policy/resolve.ts";
import { readBaseline } from "./baseline.ts";
import type { Operation, ReadRequest } from "./command.ts";
import { unknownName } from "./config-names.ts";
import { validatePreparedDelegation } from "./delegates.ts";
import { describeConfigError, describeRootError } from "./errors.ts";
import { evaluationAt } from "./evaluation.ts";
import { generatedAmong } from "./generated.ts";
import { packagesAbove } from "./packages.ts";
import { protectedPathsAt } from "./protected-config.ts";
import { gatherSelection } from "./selection.ts";
import { settlePlan } from "./settle-plan.ts";
import { settle } from "./settle.ts";
import type { AskTools, ToolIgnores } from "./tool-ignores.ts";
import { protectedTableProblem } from "./tool-tables.ts";

/** What a command needs from outside. Tests pass adapters of their own. */
export interface CommandDeps {
  readonly adapters: (
    pins: Pins,
    tables?: ToolTables,
    editor?: EditorSettings,
    localRules?: readonly string[],
    install?: InstallSettings,
    terminology?: TerminologySettings,
    rigging?: RiggingSettings
  ) => readonly Adapter[];
}

export interface Prepared {
  readonly protectedPaths?: ReadonlyMap<string, readonly Protected[]>;
  readonly adapters: readonly Adapter[];
  readonly config: RopesConfig;
  readonly plan: Plan;
  /** Every root-relative file the repository has, as rule packs see it. */
  readonly present: readonly string[];
  readonly root: RepoRoot;
}

export type PrepareResult = Operation<Prepared>;

/** The pins nearest the root: its own `mise.toml`, else the repository's. */
const pinsFor = async (root: RepoRoot): Promise<PinsResult> => {
  const near = await readPins(root.root);
  const settled =
    !near.ok || Object.keys(near.pins).length > 0 || root.vcsRoot === root.root;
  return settled ? near : await readPins(root.vcsRoot);
};

/** The descriptor held to its pin alone, as a strict run reads it. */
const exactly = ({
  tested: _tested,
  ...descriptor
}: AdapterDescriptor): AdapterDescriptor => descriptor;

const reconcileExpandedSelection = async (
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

/**
 * Everything `explain`, `check` and `fix` share: find the root, load the
 * config and the pins, expand the selection and resolve the plan. All three
 * verbs get their plan here, so none can run what another would not show.
 */
export const prepare = async (
  request: ReadRequest,
  deps: CommandDeps,
  includeSkipped = false,
  starter?: RopesConfig,
  askTools?: AskTools,
  inputs: {
    readonly marked?: ReadonlySet<string>;
    readonly previewRoot?: string;
  } = {}
): Promise<PrepareResult> => {
  const evaluation = evaluationAt(request.at);
  if (!evaluation.ok) {
    return evaluation;
  }
  const found = await discoverRoot(request.cwd);
  if (!found.ok) {
    return { error: describeRootError(found.error), ok: false };
  }
  const root = found.value;
  const [config, pins] = await Promise.all([
    loadConfig(root.root, starter),
    pinsFor(root),
  ]);
  if (!config.ok) {
    return { error: describeConfigError(config.error), ok: false };
  }
  if (!pins.ok) {
    return { error: pins.message, ok: false };
  }
  const effectiveConfig: RopesConfig =
    request.rigging === true
      ? {
          ...config.value,
          settings: [
            ...config.value.settings.filter(
              (entry) => entry.key !== "rigging.enabled"
            ),
            {
              key: "rigging.enabled",
              source: { kind: "default" },
              value: true,
            },
          ],
        }
      : config.value;
  // Only the copy has the repaired setup. Selection, sparse paths and the
  // record still belong to the checkout.
  const toolRoot = inputs.previewRoot ?? root.root;
  const settled = await settle(
    deps.adapters(
      pins.pins,
      effectiveConfig.tools,
      effectiveConfig.editor,
      effectiveConfig.rulesLocal?.value,
      effectiveConfig.install,
      effectiveConfig.terminology,
      effectiveConfig.rigging
    ),
    toolRoot,
    effectiveConfig
  );
  if (!settled.ok) {
    return settled;
  }
  const { adapters } = settled;
  const owned = adapters.flatMap((adapter) => adapter.descriptor.owns ?? []);
  const descriptors = adapters.map(({ descriptor }) => descriptor);
  const unknown = unknownName(effectiveConfig, descriptors);
  if (unknown !== undefined) {
    return { error: unknown, ok: false };
  }
  const gathered = await gatherSelection(root, request, owned, descriptors);
  if (!gathered.ok) {
    return gathered;
  }
  const { candidateProgram, changed, named, present } = gathered.value;
  let { all, selection } = gathered.value;
  let diffFocus: PathPlanInput["diffFocus"];
  const protectedPaths = await protectedPathsAt(root.root, effectiveConfig, [
    ...all,
    ...owned,
  ]);
  const [packages, generated, baseline] = await Promise.all([
    packagesAbove(root.root, all),
    inputs.marked ?? generatedAmong(root, all),
    readBaseline(root.root),
  ]);
  if (!baseline.ok) {
    return baseline;
  }
  const resolve = (
    paths: readonly string[],
    targets: readonly PackageTarget[] = [],
    ignored?: ToolIgnores,
    focus: PathPlanInput["diffFocus"] = diffFocus,
    activeSelection: Selection = selection
  ): Plan =>
    resolvePlan({
      baseline: baseline.value,
      config: effectiveConfig,
      ...(focus === undefined ? {} : { diffFocus: focus }),
      ...(ignored === undefined ? {} : { ignored }),
      descriptors: adapters.map(({ descriptor }) =>
        request.strict === true ? exactly(descriptor) : descriptor
      ),
      evaluation: evaluation.value,
      generated,
      packages,
      paths,
      present,
      protectedPaths,
      root: toolRoot,
      selection: activeSelection,
      targets,
    });
  if (selection.kind === "changes" && candidateProgram.size > 0) {
    const probe = resolve(all, [], undefined, {
      changed,
      expandedAdapters: candidateProgram,
    });
    const activeExpanded = new Set(
      probe.batches
        .map((batch) => batch.adapter)
        .filter((id) => candidateProgram.has(id))
    );
    if (activeExpanded.size > 0) {
      selection = {
        ...selection,
        expandedAdapters: [...activeExpanded].toSorted(),
      };
      diffFocus = { changed, expandedAdapters: activeExpanded };
    } else {
      all = [...changed];
    }
  }
  const unread = await protectedTableProblem(
    root.root,
    effectiveConfig,
    adapters,
    resolve
  );
  if (unread !== null) {
    return { error: unread, ok: false };
  }
  // A file the caller named stays in the plan even when the config leaves it
  // out, so `explain` can say why. A file that only turned up while expanding
  // a directory does not: the first pass finds those, the second drops them.
  const keep = new Set(named);
  const candidates = resolve(all)
    .paths.filter((entry) => {
      if (
        diffFocus !== undefined &&
        !diffFocus.changed.has(entry.path) &&
        entry.steps.length === 0
      ) {
        return false;
      }
      return (
        includeSkipped || entry.skipped === undefined || keep.has(entry.path)
      );
    })
    .map((entry) => entry.path);
  // Naming a path outside the root is an error. Expanding a directory must
  // not reach one either, so a symlink that leads out of the root is dropped.
  const inside = await Promise.all(
    candidates.map(async (candidate) => {
      if (keep.has(candidate)) {
        return true;
      }
      const located = await toRootRelative(root.root, root.root, candidate);
      return located.ok;
    })
  );
  const selectedPaths = candidates.filter((_, index) => inside[index] === true);
  const initialPlan = await settlePlan(
    (targets, ignored) => resolve(selectedPaths, targets, ignored),
    (first) => askTools?.(adapters, first),
    root.root
  );
  const plan = await reconcileExpandedSelection(
    initialPlan,
    selection,
    diffFocus,
    changed,
    (prunedPaths, nextFocus, nextSelection) =>
      settlePlan(
        (targets, ignored) =>
          resolve(prunedPaths, targets, ignored, nextFocus, nextSelection),
        (first) => askTools?.(adapters, first),
        root.root
      )
  );
  return await validatePreparedDelegation({
    adapters,
    config: effectiveConfig,
    plan,
    present,
    protectedPaths,
    root,
  });
};
