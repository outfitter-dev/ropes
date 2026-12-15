import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { RopesConfig } from "../contracts/config.ts";
import type { Delegated, Protected } from "../contracts/delegation.ts";
import type { PlannedPath, PlanStep, PolicyValue } from "../contracts/plan.ts";
import type { PackageTarget } from "../contracts/targets.ts";
import { inRunOrder, packageOf, toStep } from "./batches.ts";
import { delegatedAdapter, protectedAt } from "./delegates.ts";
import type { Matcher } from "./glob.ts";
import { withoutIgnored } from "./ignored.ts";
import { targetSteps } from "./targets.ts";

export interface PathPlanInput {
  readonly protectedPaths?: ReadonlyMap<string, readonly Protected[]>;
  readonly config: RopesConfig;
  /** File-mode readers determine default scope independently of project membership. */
  readonly defaultDescriptors?: readonly AdapterDescriptor[];
  /** In execution order. */
  readonly descriptors: readonly AdapterDescriptor[];
  /**
   * When present (for `--changes`), paths outside `changed` only receive
   * steps from adapters listed in `expandedAdapters`.
   */
  readonly diffFocus?: {
    readonly changed: ReadonlySet<string>;
    readonly expandedAdapters: ReadonlySet<string>;
  };
  /** By adapter id, the files its own tool said it leaves out. */
  readonly ignored?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * Root-relative directories that are packages. A file belongs to the
   * nearest one above it, or to the workspace when there is none.
   */
  readonly packages: readonly string[];
  /** Actual files, when the command boundary collected them. */
  readonly presentFiles?: ReadonlySet<string>;
  /** The files a pack adapter's shipped rules read, when it runs no others. */
  readonly ruleReaders?: ReadonlyMap<string, Matcher>;
  readonly ruleWriters?: ReadonlyMap<string, Matcher>;
  /** Declared support evidence collected at the command boundary. */
  readonly targets?: readonly PackageTarget[];
}

export interface Scope {
  readonly delegated: (path: string) => readonly Delegated[];
  readonly included: Matcher;
  readonly excluded: Matcher;
  /** One matcher per override, in file order. */
  readonly overrides: readonly Matcher[];
}

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot);
};

/**
 * The base settings, then every override whose globs match the path, in file
 * order. A later override replaces an earlier value for the same key, and the
 * value keeps the provenance of the override that set it.
 */
const policyFor = (
  path: string,
  config: RopesConfig,
  scope: Scope
): PolicyValue[] => {
  const byKey = new Map<string, PolicyValue>();
  const layers = [
    config.settings,
    ...config.overrides
      .filter((_, index) => scope.overrides[index]?.(path) === true)
      .map((override) => override.settings),
  ];
  for (const setting of layers.flat()) {
    byKey.set(setting.key, setting);
  }
  return [...byKey.values()].toSorted((left, right) =>
    left.key < right.key ? -1 : 1
  );
};

const stepsFor = (
  path: string,
  policy: readonly PolicyValue[],
  descriptors: readonly AdapterDescriptor[]
): PlanStep[] => {
  const extension = extensionOf(path);
  const keysSet = (to: boolean): Set<string> =>
    new Set(
      policy
        .filter((setting) => setting.value === to)
        .map((setting) => setting.key)
    );
  const off = keysSet(false);
  const on = keysSet(true);
  const selected = inRunOrder(descriptors).filter(
    (descriptor) =>
      (descriptor.project?.inputs.has(path) === true ||
        descriptor.extensions.includes("*") ||
        descriptor.extensions.includes(extension) ||
        descriptor.owns?.includes(path) === true) &&
      (descriptor.pathPrefixes === undefined ||
        descriptor.pathPrefixes.some((prefix) => path.startsWith(prefix))) &&
      (descriptor.optIn === true
        ? on.has(descriptor.enabledBy)
        : !off.has(descriptor.enabledBy))
  );
  const formatted = selected.some(
    (descriptor) => descriptor.formats === true || descriptor.setup === true
  );
  return selected
    .filter((descriptor) => !formatted || descriptor.fallbackFormat !== true)
    .map(toStep);
};

/**
 * The steps of one path. A file Ropes writes whole, such as a preset, is
 * part of the setup, and only `doctor --fix` writes the setup. So a step of
 * another adapter may read such a file and never write it. A root config is
 * a person's file, and stays theirs to fix.
 */
const guarded = (
  path: string,
  steps: readonly PlanStep[],
  descriptors: readonly AdapterDescriptor[]
): PlanStep[] => {
  const whole = descriptors.some(
    (descriptor) =>
      descriptor.setup === true &&
      descriptor.owns?.includes(path) === true &&
      descriptor.layers?.[path] !== "root" &&
      steps.some((step) => step.adapter === descriptor.id)
  );
  if (!whole) {
    return [...steps];
  }
  const formatters = new Set(
    descriptors
      .filter((descriptor) => descriptor.formats === true)
      .map((descriptor) => descriptor.id)
  );
  return steps
    .filter((step) => step.setup === true || !formatters.has(step.adapter))
    .map((step) =>
      step.setup !== true && step.writes ? { ...step, writes: false } : step
    );
};

/**
 * Whether a check that policy leaves on reads this file. An adapter that
 * accepts every path, such as the editor's text check, names no kind, so it
 * brings no file in. Shipped rules bring in the files they are scoped to,
 * and a file that is not there is brought in by nothing.
 */
const isRead = (
  path: string,
  policy: readonly PolicyValue[],
  input: PathPlanInput
): boolean =>
  input.presentFiles?.has(path) !== false &&
  stepsFor(
    path,
    policy,
    (input.defaultDescriptors ?? input.descriptors).filter(
      (descriptor) =>
        (!descriptor.extensions.includes("*") ||
          descriptor.contributesDefaultScope === true) &&
        input.ruleReaders?.get(descriptor.id)?.(path) !== false
    )
  ).length > 0;

/** Whether an adapter that policy leaves on keeps this exact file. */
const isKept = (
  path: string,
  policy: readonly PolicyValue[],
  descriptors: readonly AdapterDescriptor[]
): boolean =>
  stepsFor(
    path,
    policy,
    descriptors.filter((descriptor) => descriptor.owns?.includes(path) === true)
  ).length > 0;

/** Whether an enabled setup adapter owns this path as an opaque prebuilt artifact. */
const isNonSourceOwned = (
  path: string,
  policy: readonly PolicyValue[],
  descriptors: readonly AdapterDescriptor[]
): boolean =>
  stepsFor(
    path,
    policy,
    descriptors.filter(
      (descriptor) =>
        descriptor.setup === true &&
        descriptor.nonSourceOwned?.includes(path) === true
    )
  ).length > 0;

const projectIncludes = (path: string, input: PathPlanInput): boolean =>
  input.config.include.source.kind === "default" &&
  input.descriptors.some(({ project }) => project?.inputs.has(path) === true);

export const planPath = (
  path: string,
  input: PathPlanInput,
  scope: Scope
): PlannedPath => {
  const inPackage = packageOf(path, input.packages);
  const policy = policyFor(path, input.config, scope);
  const delegated = scope.delegated(path);
  const protectedBy =
    input.protectedPaths?.get(path) ?? protectedAt(input.config, path);
  if (scope.excluded(path)) {
    // The policy is still stated, so a reader can tell a kept file that is
    // excluded while its adapter is on from one whose adapter is off.
    return {
      package: inPackage,
      path,
      policy,
      ...(protectedBy.length === 0 ? {} : { protected: protectedBy }),
      skipped: { reason: "excluded", source: input.config.exclude.source },
      steps: [],
    };
  }
  // A kept file needs no `include` entry. When policy switches its adapter
  // off, the path is treated like any other. A config that states no
  // `include` also covers each kind of file a check it switches on reads.
  const included =
    isKept(path, policy, input.descriptors) ||
    scope.included(path) ||
    (input.config.include.source.kind === "default" &&
      isRead(path, policy, input));
  const projectIncluded = projectIncludes(path, input);
  if (
    delegated.length === 0 &&
    protectedBy.length === 0 &&
    !included &&
    !projectIncluded
  ) {
    return {
      package: inPackage,
      path,
      policy: [],
      skipped: { reason: "not-included", source: input.config.include.source },
      steps: [],
    };
  }
  const nonSourceOwned = isNonSourceOwned(path, policy, input.descriptors);
  const wanted = guarded(
    path,
    stepsFor(
      path,
      policy,
      input.descriptors.filter(
        (descriptor) =>
          (included || (projectIncluded && descriptor.project !== undefined)) &&
          (!nonSourceOwned || descriptor.setup === true) &&
          !delegatedAdapter(descriptor, delegated) &&
          !(protectedBy.length > 0 && descriptor.setup === true) &&
          (input.diffFocus === undefined ||
            input.diffFocus.changed.has(path) ||
            input.diffFocus.expandedAdapters.has(descriptor.id)) &&
          (descriptor.target === undefined ||
            input.presentFiles === undefined ||
            input.presentFiles.has(path)) &&
          !(
            descriptor.extensions.includes("*") &&
            descriptor.setup !== true &&
            input.presentFiles !== undefined &&
            !input.presentFiles.has(path)
          )
      )
    ).map((step) => ({
      ...step,
      writes:
        protectedBy.length === 0 &&
        (input.diffFocus === undefined || input.diffFocus.changed.has(path)) &&
        (step.writes || input.ruleWriters?.get(step.adapter)?.(path) === true),
    })),
    input.descriptors
  );
  const { ignored, kept: candidates } = withoutIgnored(
    path,
    wanted,
    input.ignored
  );
  const { steps, targets } = targetSteps(
    candidates,
    input.descriptors,
    inPackage,
    input.targets ?? []
  );
  const layer = input.descriptors.find(
    (descriptor) =>
      descriptor.layers?.[path] !== undefined &&
      steps.some((step) => step.adapter === descriptor.id)
  )?.layers?.[path];
  return {
    ...(layer === undefined ? {} : { layer }),
    ...(delegated.length === 0 ? {} : { delegated }),
    ...(ignored.length === 0 ? {} : { ignored }),
    ...(protectedBy.length === 0 ? {} : { protected: protectedBy }),
    package: inPackage,
    path,
    policy,
    steps,
    ...(targets.length === 0 ? {} : { targets }),
  };
};
