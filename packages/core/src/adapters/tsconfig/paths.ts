import { ROPES_MANAGED_DIR } from "../managed.ts";

/** The copy of the preset as this Ropes ships it. */
export const PRESET_PATH = `${ROPES_MANAGED_DIR}/presets/tsconfig.json`;

/** The compiler's own config, which must extend the copy. */
export const ROOT_PATH = "tsconfig.json";
