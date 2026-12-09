import { layerBoundariesRule } from "./layer-boundaries.ts";
import { noDeepRelativeImportsRule } from "./no-deep-relative-imports.ts";
import { noInlinePathContainmentRule } from "./no-inline-path-containment.ts";
import { noNestedBarrelRule } from "./no-nested-barrel.ts";
import { noOneShotProcessGoneRule } from "./no-one-shot-process-gone.ts";
import { noSharedTmpdirInTestsRule } from "./no-shared-tmpdir-in-tests.ts";
import { noUnsanitizedGitEnvRule } from "./no-unsanitized-git-env.ts";
import type { Plugin } from "./types.ts";

/** Self-contained lexical import-boundary, hygiene, and subprocess-safety plugin shipped by Ropes. */
export const ropesPlugin: Plugin = {
  meta: {
    name: "ropes",
  },
  rules: {
    "layer-boundaries": layerBoundariesRule,
    "no-deep-relative-imports": noDeepRelativeImportsRule,
    "no-inline-path-containment": noInlinePathContainmentRule,
    "no-nested-barrel": noNestedBarrelRule,
    "no-one-shot-process-gone": noOneShotProcessGoneRule,
    "no-shared-tmpdir-in-tests": noSharedTmpdirInTestsRule,
    "no-unsanitized-git-env": noUnsanitizedGitEnvRule,
  },
};

export default ropesPlugin;
