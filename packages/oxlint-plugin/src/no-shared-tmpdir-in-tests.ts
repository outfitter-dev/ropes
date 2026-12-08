import {
  isIdentifier,
  isMemberExpression,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import { normalizeOptionPath, relativeToCwd } from "./specifiers.ts";
import type { FunctionLikeNode, Rule } from "./types.ts";

const TEST_FILE = /(?:^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/u;

const parseAllowFiles = (options: readonly unknown[]): ReadonlySet<string> => {
  const [first] = options;
  if (
    typeof first === "object" &&
    first !== null &&
    "allowFiles" in first &&
    Array.isArray(first.allowFiles)
  ) {
    return new Set(
      first.allowFiles
        .filter((item): item is string => typeof item === "string")
        .map(normalizeOptionPath)
    );
  }
  return new Set();
};

/**
 * Flags direct `tmpdir()` / `os.tmpdir()` calls inside test files, where
 * scanning or sharing the global OS temp directory races with concurrent runs.
 */
export const noSharedTmpdirInTestsRule: Rule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    if (!TEST_FILE.test(file) || parseAllowFiles(context.options).has(file)) {
      return {};
    }
    const tmpdirAliases = new Set<string>();
    const osAliases = new Set<string>();
    const shadowed: Set<string>[] = [new Set()];

    const isShadowed = (name: string): boolean => {
      for (let index = shadowed.length - 1; index >= 0; index -= 1) {
        if (shadowed[index]?.has(name) === true) {
          return true;
        }
      }
      return false;
    };
    const pushBlock = () => {
      shadowed.push(new Set());
    };
    const pushFn = (node: FunctionLikeNode) => {
      const names = new Set<string>();
      for (const param of node.params ?? []) {
        if (isIdentifier(param)) {
          names.add(param.name);
        }
      }
      shadowed.push(names);
    };
    const popScope = () => {
      if (shadowed.length > 1) {
        shadowed.pop();
      }
    };

    return {
      ArrowFunctionExpression: pushFn,
      "ArrowFunctionExpression:exit": popScope,
      BlockStatement: pushBlock,
      "BlockStatement:exit": popScope,
      CallExpression(node) {
        const callee = unwrapExpr(node.callee);
        if (
          isIdentifier(callee) &&
          tmpdirAliases.has(callee.name) &&
          !isShadowed(callee.name)
        ) {
          context.report({ messageId: "sharedTmpdir", node });
          return;
        }
        if (
          isMemberExpression(callee) &&
          isIdentifier(unwrapExpr(callee.object))
        ) {
          const obj = unwrapExpr(callee.object);
          if (
            !isIdentifier(obj) ||
            !osAliases.has(obj.name) ||
            isShadowed(obj.name)
          ) {
            return;
          }
          let prop: string | undefined;
          if (callee.computed === true) {
            prop = staticString(callee.property);
          } else if (isIdentifier(callee.property)) {
            prop = callee.property.name;
          }
          if (prop === "tmpdir") {
            context.report({ messageId: "sharedTmpdir", node });
          }
        }
      },
      FunctionDeclaration(node) {
        if (node.id !== null && node.id !== undefined) {
          shadowed.at(-1)?.add(node.id.name);
        }
        pushFn(node);
      },
      "FunctionDeclaration:exit": popScope,
      FunctionExpression: pushFn,
      "FunctionExpression:exit": popScope,
      ImportDeclaration(node) {
        const mod = node.source.value;
        if (mod !== "node:os" && mod !== "os") {
          return;
        }
        for (const spec of node.specifiers ?? []) {
          const localName = spec.local?.name;
          if (localName === undefined) {
            continue;
          }
          if (
            spec.type === "ImportDefaultSpecifier" ||
            spec.type === "ImportNamespaceSpecifier"
          ) {
            osAliases.add(localName);
          } else if (spec.imported?.name === "tmpdir") {
            tmpdirAliases.add(localName);
          }
        }
      },
      VariableDeclarator(node) {
        if (isIdentifier(node.id)) {
          shadowed.at(-1)?.add(node.id.name);
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow direct `os.tmpdir()` calls in tests in favor of an owned per-test fixture root helper.",
    },
    messages: {
      sharedTmpdir:
        "Avoid calling OS `tmpdir()` directly in tests; allocate an owned per-test fixture root so concurrent test runs cannot race.",
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allowFiles: { items: { type: "string" }, type: "array" },
        },
        type: "object",
      },
    ],
    type: "suggestion",
  },
};
