import type { Adapter } from "../adapters/adapter.ts";
import type { Pins } from "../adapters/pins.ts";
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
import { validatePreparedDelegation } from "./delegates.ts";
import { describeRootError } from "./errors.ts";
import { evaluationAt } from "./evaluation.ts";
import { generatedAmong } from "./generated.ts";
import { packagesAbove } from "./packages.ts";
import { omittedInput, projectInputs } from "./project-inputs.ts";
import { protectedPathsAt } from "./protected-config.ts";
import { gatherSelection, reconcileExpandedSelection } from "./selection.ts";
import { settlePlan } from "./settle-plan.ts";
import { configuredAdapters, exactly } from "./settle.ts";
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
    readonly projects?: boolean;
    /** The answer would mislead without the project checks, so refuse first. */
    readonly wholeProjects?: boolean;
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
  // The preview holds the repaired setup. Selection and baseline still belong to the checkout.
  const toolRoot = inputs.previewRoot ?? root.root;
  const configured = await configuredAdapters(
    deps,
    root,
    toolRoot,
    request.rigging === true,
    starter
  );
  if (!configured.ok) {
    return configured;
  }
  const {
    adapters: available,
    descriptors,
    effectiveConfig,
    owned,
  } = configured.value;
  const gathered = await gatherSelection(root, request, owned, descriptors);
  if (!gathered.ok) {
    return gathered;
  }
  const { candidateProgram, changed, named, present } = gathered.value;
  const projects = await projectInputs(
    available,
    gathered.value,
    effectiveConfig,
    {
      ask: askTools !== undefined || inputs.projects === true,
      checkout: root.root,
      root: toolRoot,
      strict: request.strict === true,
      whole: inputs.wholeProjects === true,
    }
  );
  if (!projects.ok) {
    return projects;
  }
  const { adapters } = projects.value;
  let { all } = projects.value;
  let { selection } = projects.value;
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
  const omitted = omittedInput(plan, adapters);
  if (omitted !== undefined) {
    return { error: omitted, ok: false };
  }
  return await validatePreparedDelegation({
    adapters,
    config: effectiveConfig,
    plan,
    present,
    protectedPaths,
    root,
  });
};
