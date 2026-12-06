import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { IdleCheck } from "../contracts/doctor.ts";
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
 * A check the config itself switches on, with files of its own kind: no
 * setup step, no every-path check. A check that is on only by default is
 * left out, since a config that narrows `include` did not ask for it.
 */
const judged =
  (config: IdleInput["config"]) =>
  (descriptor: AdapterDescriptor): boolean =>
    [config.settings, ...config.overrides.map(({ settings }) => settings)]
      .flat()
      .some(
        ({ key, source, value }) =>
          key === descriptor.enabledBy &&
          value === true &&
          source.kind === "file"
      ) &&
    descriptor.setup !== true &&
    descriptor.fallbackFormat !== true &&
    descriptor.extensions.length > 0 &&
    !descriptor.extensions.includes("*");

const ranBy =
  (id: string) =>
  (planned: PlannedPath | undefined): boolean =>
    planned?.steps.some((step) => step.adapter === id) === true;

/**
 * The checks that are switched on, have files of their kind here, and run on
 * none of them because `include` or `exclude` leaves every one out. Pure: the
 * plan as it stands is compared with the plan the same policy would give if
 * no file were left out. A file Ropes keeps is planned whatever `include`
 * says, so it does not count as a file the check reads.
 */
export const idleChecks = (input: IdleInput): IdleCheck[] => {
  const { config } = input;
  const all = {
    ...input,
    // When a rule starts to block does not change which files a check
    // reads, so a scheduled rule is resolved at a fixed instant.
    evaluation: { at: "1970-01-01T00:00:00.000Z", simulated: false },
    paths: input.present,
    selection: { kind: "workspace" as const },
  };
  const real = new Map(
    resolvePlan(all).paths.map((planned) => [planned.path, planned])
  );
  const open = resolvePlan({
    ...all,
    config: {
      ...config,
      exclude: { ...config.exclude, value: [] },
      include: { ...config.include, value: ["**/*"] },
    },
  }).paths;
  const kept = new Set(
    input.descriptors.flatMap((descriptor) => descriptor.owns ?? [])
  );
  const seen = new Set<string>();
  return input.descriptors
    .filter(judged(config))
    .flatMap((descriptor): IdleCheck[] => {
      const ran = ranBy(descriptor.id);
      const wanted = open.filter(
        (planned) => !kept.has(planned.path) && ran(planned)
      );
      const [first] = wanted;
      const name = `${descriptor.enabledBy}:${descriptor.tool}`;
      if (
        first === undefined ||
        seen.has(name) ||
        wanted.some((planned) => ran(real.get(planned.path)))
      ) {
        return [];
      }
      const skipped = wanted.flatMap(
        (planned) => real.get(planned.path)?.skipped ?? []
      );
      const decided =
        skipped.find((one) => one.reason === "not-included") ?? skipped[0];
      // Left without a step for another reason, such as a delegate.
      if (decided === undefined || skipped.length < wanted.length) {
        return [];
      }
      seen.add(name);
      return [
        {
          adapter: descriptor.id,
          example: first.path,
          files: wanted.length,
          reason: decided.reason,
          setting: descriptor.enabledBy,
          source: decided.source,
          tool: descriptor.tool,
        },
      ];
    });
};
