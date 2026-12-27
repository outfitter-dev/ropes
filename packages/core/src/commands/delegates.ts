import { delegationConflict } from "../policy/delegates.ts";
import { undividedConflict, undividedOn } from "../policy/undivided.ts";
import { filesUnder } from "./files.ts";
import type { Prepared, PrepareResult } from "./prepare.ts";

/** Configuration conflicts remain errors under a partial selection. */
export const validatePreparedDelegation = async (
  value: Prepared
): Promise<PrepareResult> => {
  const { adapters, config, plan, present, root } = value;
  const descriptors = adapters.map(({ descriptor }) => descriptor);
  const overridden =
    (config.delegates ?? []).length > 0 &&
    config.overrides.some((override) =>
      override.settings.some((setting) => setting.value === true)
    );
  if (
    !overridden &&
    !descriptors.some((descriptor) => undividedOn(config, descriptor))
  ) {
    return { ok: true, value };
  }
  const paths =
    (config.delegates ?? []).length === 0
      ? []
      : [
          ...new Set([
            ...present,
            ...plan.paths.map((entry) => entry.path),
            ...(await filesUnder(root, "")),
          ]),
        ];
  const error =
    (overridden ? delegationConflict(config, paths) : undefined) ??
    undividedConflict(config, descriptors, paths);
  return error === undefined ? { ok: true, value } : { error, ok: false };
};
