import {
  isCallExpression,
  isIdentifier,
  isMemberExpression,
  isProperty,
  propertyName,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import { normalizeOptionPath, relativeToCwd } from "./specifiers.ts";
import type {
  AstNode,
  Definition,
  IdentifierNode,
  ImportExpressionNode,
  LexicalScope,
  ObjectExpressionNode,
  Rule,
  RuleContext,
} from "./types.ts";

type SourceCode = RuleContext["sourceCode"];

const fromOs = (source: AstNode | undefined): boolean => {
  const name = staticString(source);
  return name === "os" || name === "node:os";
};

// Resolve each reference at its own site. An alias can be used in a function
// whose parameters shadow the module binding at the alias declaration.
const definition = (
  source: SourceCode,
  node: IdentifierNode
): Definition | undefined => {
  let scope: LexicalScope | null = source.getScope(node);
  while (scope !== null) {
    const binding = scope.set.get(node.name);
    if (binding !== undefined) {
      return binding.defs[0];
    }
    scope = scope.upper;
  }
  return undefined;
};

const isImport = (node: AstNode): node is ImportExpressionNode =>
  node.type === "ImportExpression";

const isPattern = (node: AstNode | undefined): node is ObjectExpressionNode =>
  node?.type === "ObjectPattern";

const takesTmpdir = (pattern: AstNode | undefined, name: string): boolean =>
  isPattern(pattern) &&
  pattern.properties?.some(
    (prop) =>
      isProperty(prop) &&
      propertyName(prop) === "tmpdir" &&
      isIdentifier(prop.value) &&
      prop.value.name === name
  ) === true;

type Origin = "os" | "tmpdir" | undefined;

const imported = (
  binding: Extract<Definition, { type: "ImportBinding" }>
): Origin => {
  const { node, parent } = binding;
  if ("moduleReference" in node) {
    return fromOs(node.moduleReference?.expression) ? "os" : undefined;
  }
  if (!("source" in parent) || !fromOs(parent.source)) {
    return undefined;
  }
  if (
    node.type === "ImportDefaultSpecifier" ||
    node.type === "ImportNamespaceSpecifier"
  ) {
    return "os";
  }
  return "imported" in node && node.imported?.name === "tmpdir"
    ? "tmpdir"
    : undefined;
};

const loadsOs = (source: SourceCode, node: AstNode): boolean => {
  if (isImport(node)) {
    return fromOs(node.source);
  }
  if (!isCallExpression(node)) {
    return false;
  }
  const callee = unwrapExpr(node.callee);
  return (
    isIdentifier(callee) &&
    callee.name === "require" &&
    node.arguments?.length === 1 &&
    fromOs(node.arguments[0]) &&
    definition(source, callee) === undefined
  );
};

/** Follow static initializers only. A cycle or unrelated binding ends the search. */
const origin = (
  source: SourceCode,
  expression: AstNode | null | undefined,
  seen = new Set<Definition>()
): Origin => {
  const node = unwrapExpr(expression);
  if (node === undefined) {
    return undefined;
  }
  if (isMemberExpression(node)) {
    const name =
      node.computed !== true && isIdentifier(node.property)
        ? node.property.name
        : staticString(node.property);
    return name === "tmpdir" && origin(source, node.object, seen) === "os"
      ? "tmpdir"
      : undefined;
  }
  if (!isIdentifier(node)) {
    return loadsOs(source, node) ? "os" : undefined;
  }
  const binding = definition(source, node);
  if (binding?.type === "ImportBinding") {
    return imported(binding);
  }
  if (binding?.type !== "Variable" || seen.has(binding)) {
    return undefined;
  }
  seen.add(binding);
  const { id, init } = binding.node;
  if (isIdentifier(id)) {
    return origin(source, init, seen);
  }
  return takesTmpdir(id, node.name) && origin(source, init, seen) === "os"
    ? "tmpdir"
    : undefined;
};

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
 * Flags `tmpdir()` / `os.tmpdir()` calls and aliases in test files, where
 * scanning or sharing the global OS temp directory races with concurrent runs.
 */
export const noSharedTmpdirInTestsRule: Rule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    if (!TEST_FILE.test(file) || parseAllowFiles(context.options).has(file)) {
      return {};
    }
    return {
      CallExpression(node) {
        if (origin(context.sourceCode, node.callee) === "tmpdir") {
          context.report({ messageId: "sharedTmpdir", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow `os.tmpdir()` calls and aliases in tests in favor of an owned per-test fixture root helper.",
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
