import { isIdentifier, staticString } from "./ast-helpers.ts";
import {
  findProperty,
  isSanitizedEnv,
  isShellSpawn,
  optionsFor,
  pushFunctionScope,
  SPAWN_CALLEES,
  spawnApiOf,
  startsWithGit,
} from "./git-env-analysis.ts";
import type { Scope } from "./git-env-analysis.ts";
import type { Rule } from "./types.ts";

const CHILD_PROCESS_MODULES = new Set(["child_process", "node:child_process"]);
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
    const scopes: Scope[] = [new Map()];
    const childProcessNamespaces = new Set<string>();
    const spawnAliases = new Map<string, string>();
    const pushBlock = () => {
      scopes.push(new Map());
    };
    const popScope = () => {
      if (scopes.length > 1) {
        scopes.pop();
      }
    };

    return {
      ArrowFunctionExpression(node) {
        pushFunctionScope(scopes, node);
      },
      "ArrowFunctionExpression:exit": popScope,
      BlockStatement: pushBlock,
      "BlockStatement:exit": popScope,
      CallExpression(node) {
        const api = spawnApiOf(node, childProcessNamespaces, spawnAliases);
        if (api === undefined) {
          return;
        }
        if (!startsWithGit(node.arguments?.[0], scopes, isShellSpawn(api))) {
          return;
        }
        const options = optionsFor(node, scopes);
        const envFound =
          options === undefined
            ? undefined
            : findProperty(options.node, "env", options.scopes);
        if (
          envFound !== undefined &&
          isSanitizedEnv(envFound.value, sanitizers, envFound.scopes)
        ) {
          return;
        }
        context.report({
          data: { sanitizers: [...sanitizers].join(", ") },
          messageId: "unsanitizedGitEnv",
          node,
        });
      },
      FunctionDeclaration(node) {
        pushFunctionScope(scopes, node);
      },
      "FunctionDeclaration:exit": popScope,
      FunctionExpression(node) {
        pushFunctionScope(scopes, node);
      },
      "FunctionExpression:exit": popScope,
      ImportDeclaration(node) {
        const mod = staticString(node.source);
        if (mod === undefined || !CHILD_PROCESS_MODULES.has(mod)) {
          return;
        }
        for (const spec of node.specifiers ?? []) {
          if (spec.local === undefined) {
            continue;
          }
          if (
            spec.type === "ImportNamespaceSpecifier" ||
            spec.type === "ImportDefaultSpecifier"
          ) {
            childProcessNamespaces.add(spec.local.name);
          } else if (
            spec.imported !== undefined &&
            SPAWN_CALLEES.has(spec.imported.name)
          ) {
            spawnAliases.set(spec.local.name, spec.imported.name);
          }
        }
      },
      VariableDeclarator(node) {
        if (isIdentifier(node.id)) {
          const snapshot = [...scopes];
          scopes.at(-1)?.set(node.id.name, {
            init: node.init ?? null,
            scopes: snapshot,
          });
        }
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
