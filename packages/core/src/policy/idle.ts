import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { IdleBlocker, IdleCheck } from "../contracts/doctor.ts";
import type { PlannedPath } from "../contracts/plan.ts";
import { resolvePlan } from "./resolve.ts";
import type { ResolveInput } from "./resolve.ts";

export type IdleInput = Omit<
  ResolveInput,
  "paths" | "present" | "selection"
> & {
  /** Every root-relative file in the repository. */
  readonly present: readonly string[];
};

/**
 * A check with files of its own kind: no setup step, no every-path check.
 * A check that applies only where a package supports it is left out too,
 * since whether it applies is not a matter of which files are selected.
 */
const judged = (descriptor: AdapterDescriptor): boolean =>
  descriptor.setup !== true &&
  descriptor.fallbackFormat !== true &&
  descriptor.target === undefined &&
  descriptor.extensions.length > 0 &&
  !descriptor.extensions.includes("*");

/**
 * True when the config itself switches the check on for this file. A check
 * that is on only by default is left out, since a config that narrows
 * `include` did not ask for it, and so is a file an override written for
 * other files does not reach.
 */
const asked =
  (key: string) =>
  (planned: PlannedPath): boolean =>
    planned.policy.some(
      (setting) =>
        setting.key === key &&
        setting.value === true &&
        setting.source.kind === "file"
    );

const ranBy =
  (id: string) =>
  (planned: PlannedPath | undefined): boolean =>
    planned?.steps.some((step) => step.adapter === id) === true;

const byPath = (paths: readonly PlannedPath[]) =>
  new Map(paths.map((planned) => [planned.path, planned]));

/**
 * The checks that are switched on, have files of their kind here, and run on
 * none of them because `include` or `exclude` leaves every one out. Pure: the
 * plan as it stands is compared with the plans the same policy would give
 * with one filter lifted, and with both. A filter is named when lifting the
 * other alone still leaves a file out, so each one named has to change. A
 * file Ropes keeps is planned whatever `include` says, so it does not count
 * as a file the check reads.
 */
export const idleChecks = (input: IdleInput): IdleCheck[] => {
  const { config } = input;
  const plan = (
    lift: readonly IdleBlocker["setting"][]
  ): readonly PlannedPath[] =>
    resolvePlan({
      ...input,
      config: {
        ...config,
        ...(lift.includes("exclude")
          ? { exclude: { ...config.exclude, value: [] } }
          : {}),
        ...(lift.includes("include")
          ? { include: { ...config.include, value: ["**/*"] } }
          : {}),
      },
      // When a rule starts to block does not change which files a check
      // reads, so a scheduled rule is resolved at a fixed instant.
      evaluation: { at: "1970-01-01T00:00:00.000Z", simulated: false },
      paths: input.present,
      selection: { kind: "workspace" as const },
    }).paths;
  const real = byPath(plan([]));
  const open = plan(["exclude", "include"]);
  const kept = new Set(
    input.descriptors.flatMap((descriptor) => descriptor.owns ?? [])
  );
  // Only built when a check turns out to be idle.
  const lifted = new Map<IdleBlocker["setting"], Map<string, PlannedPath>>();
  const without = (setting: IdleBlocker["setting"]) => {
    const made = lifted.get(setting) ?? byPath(plan([setting]));
    lifted.set(setting, made);
    return made;
  };
  const seen = new Set<string>();
  return input.descriptors.filter(judged).flatMap((descriptor): IdleCheck[] => {
    const ran = ranBy(descriptor.id);
    const wanted = open
      .filter((planned) => !kept.has(planned.path) && ran(planned))
      .filter(asked(descriptor.enabledBy));
    const [first] = wanted;
    const name = `${descriptor.enabledBy}:${descriptor.tool}`;
    if (
      first === undefined ||
      seen.has(name) ||
      wanted.some((planned) => ran(real.get(planned.path)))
    ) {
      return [];
    }
    // `include` leaves a file out when lifting `exclude` alone does not
    // bring it in, and the other way round.
    const leaves = (setting: IdleBlocker["setting"]): boolean => {
      const other = without(setting === "include" ? "exclude" : "include");
      return wanted.some((planned) => !ran(other.get(planned.path)));
    };
    const blockers = (["include", "exclude"] as const)
      .filter(leaves)
      .map((setting) => ({ setting, source: config[setting].source }));
    if (blockers.length === 0) {
      return [];
    }
    seen.add(name);
    return [
      {
        adapter: descriptor.id,
        blockers,
        example: first.path,
        files: wanted.length,
        setting: descriptor.enabledBy,
        tool: descriptor.tool,
      },
    ];
  });
};
