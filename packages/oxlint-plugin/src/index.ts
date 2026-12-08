import { layerBoundariesRule } from "./layer-boundaries.ts";
import { noDeepRelativeImportsRule } from "./no-deep-relative-imports.ts";
import type { Plugin } from "./types.ts";

/** Self-contained lexical import-boundary plugin shipped by Ropes. */
export const ropesPlugin: Plugin = {
  meta: {
    name: "ropes",
  },
  rules: {
    "layer-boundaries": layerBoundariesRule,
    "no-deep-relative-imports": noDeepRelativeImportsRule,
  },
};

export default ropesPlugin;
