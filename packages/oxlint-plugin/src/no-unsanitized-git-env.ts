import { isSanitizedEnv } from "./git-env-analysis.ts";
import type { GitCall } from "./git-launcher.ts";
import { gitInvocation } from "./git-launcher.ts";
import { gitShell } from "./git-shell.ts";
import type { AstNode, Rule } from "./types.ts";

const DEFAULT_SANITIZERS = ["gitReadOnlyEnv", "gitSafeEnv", "testGitEnv"];

const parseSanitizers = (options: readonly unknown[]): ReadonlySet<string> => {
  const [first] = options;
  if (
    typeof first === "object" &&
    first !== null &&
    "sanitizers" in first &&
    Array.isArray(first.sanitizers)
  ) {
    const names = first.sanitizers.filter(
      (item): item is string => typeof item === "string" && item !== ""
    );
    if (names.length > 0) {
      return new Set(names);
    }
  }
  return new Set(DEFAULT_SANITIZERS);
};

/**
 * Flags direct `git` subprocess spawns that omit a sanitized environment helper
 * (e.g. `gitSafeEnv`, `gitReadOnlyEnv`, `testGitEnv`), preventing hook-exported
 * `GIT_DIR` / `GIT_WORK_TREE` variables from hijacking `git -C` calls.
 */
export const noUnsanitizedGitEnvRule: Rule = {
  create(context) {
    const sanitizers = parseSanitizers(context.options);
    const check = (node: AstNode, call: GitCall | undefined) => {
      if (call && !isSanitizedEnv(context.sourceCode, call.env, sanitizers)) {
        context.report({
          data: { sanitizers: [...sanitizers].join(", ") },
          messageId: "unsanitizedGitEnv",
          node,
        });
      }
    };
    return {
      CallExpression(node) {
        check(node, gitInvocation(context.sourceCode, node));
      },
      TaggedTemplateExpression(node) {
        check(node, gitShell(context.sourceCode, node));
      },
    };
  },
  meta: {
    docs: {
      description:
        "Require direct git subprocess spawns to pass a sanitized environment helper.",
    },
    messages: {
      unsanitizedGitEnv:
        "Direct git subprocess call must pass a sanitized `env` ({{sanitizers}}) so hook-exported GIT_DIR cannot override cwd or `-C`.",
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          sanitizers: { items: { type: "string" }, type: "array" },
        },
        type: "object",
      },
    ],
    type: "problem",
  },
};
