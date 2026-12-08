import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { RopesConfig } from "../contracts/config.ts";
import {
  advisoryOnlyViolation,
  unknownEnforcement,
} from "../policy/enforcement.ts";
import { unknownOff, unknownPacks } from "../policy/packs.ts";

/** The first rule or pack the config names that no adapter here knows. */
export const unknownName = (
  config: RopesConfig,
  descriptors: readonly AdapterDescriptor[]
): string | undefined => {
  const file = config.file ?? "the Ropes config";
  const level = unknownEnforcement(config, descriptors);
  if (level !== undefined) {
    return `${config.file ?? "the config"}: rules.enforcement names unknown rule "${level}". Use a shipped rule ID, or <tool>/<rule> with the tool a finding names as its source.`;
  }
  const locked = advisoryOnlyViolation(config, descriptors);
  if (locked !== undefined) {
    return locked;
  }
  const [off] = unknownOff(config, descriptors);
  if (off !== undefined) {
    return `${file}: rules.off: Ropes ships no rule pack or rule named "${off}".`;
  }
  const [pack] = unknownPacks(config, descriptors);
  return pack === undefined
    ? undefined
    : `${file}: rules.packs: Ropes ships no rule pack named "${pack}".`;
};
