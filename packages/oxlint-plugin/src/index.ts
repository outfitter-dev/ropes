import { layerBoundariesRule } from "./layer-boundaries.ts";
import { noDeepRelativeImportsRule } from "./no-deep-relative-imports.ts";
import { noNestedBarrelRule } from "./no-nested-barrel.ts";
import type { Plugin } from "./types.ts";

/** Self-contained lexical import-boundary and hygiene plugin shipped by Ropes. */
export const ropesPlugin: Plugin = {
  meta: {
    name: "ropes",
  },
  rules: {
    "layer-boundaries": layerBoundariesRule,
    "no-deep-relative-imports": noDeepRelativeImportsRule,
    "no-nested-barrel": noNestedBarrelRule,
  },
};

export default ropesPlugin;
