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
  MemberExpressionNode,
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

const hasDefault = (
  node: AstNode | undefined
): node is AstNode & { readonly left: AstNode } =>
  node?.type === "AssignmentPattern";

const destructuredKey = (
  pattern: AstNode | undefined,
  name: string
): string | undefined => {
  if (!isPattern(pattern)) {
    return undefined;
  }
  for (const prop of pattern.properties ?? []) {
    if (!isProperty(prop)) {
      continue;
    }
    const value = hasDefault(prop.value) ? prop.value.left : prop.value;
    if (isIdentifier(value) && value.name === name) {
      return propertyName(prop);
    }
  }
  return undefined;
};

type Origin = "os" | "namespace" | "tmpdir";

const imported = (
  binding: Extract<Definition, { type: "ImportBinding" }>
): Origin | undefined => {
  const { node, parent } = binding;
  if ("moduleReference" in node) {
    return fromOs(node.moduleReference?.expression) ? "os" : undefined;
  }
  if (!("source" in parent) || !fromOs(parent.source)) {
    return undefined;
  }
  if (node.type === "ImportNamespaceSpecifier") {
    return "namespace";
  }
  const name = "imported" in node ? node.imported?.name : undefined;
  if (node.type === "ImportDefaultSpecifier" || name === "default") {
    return "os";
  }
  return name === "tmpdir" ? "tmpdir" : undefined;
};

const loaded = (source: SourceCode, node: AstNode): Origin | undefined => {
  if (isImport(node)) {
    return fromOs(node.source) ? "namespace" : undefined;
  }
  if (!isCallExpression(node)) {
    return undefined;
  }
  const callee = unwrapExpr(node.callee);
  return isIdentifier(callee) &&
    callee.name === "require" &&
    node.arguments?.length === 1 &&
    fromOs(node.arguments[0]) &&
    definition(source, callee) === undefined
    ? "os"
    : undefined;
};

// Both an OS object and the module namespace expose tmpdir. Only the
// namespace exposes the OS object as its default export.
const matches = (target: Origin, actual: Origin | undefined): boolean =>
  actual === target || (target === "os" && actual === "namespace");

const receiver = (
  target: Origin,
  key: string | undefined
): Origin | undefined => {
  if (target === "tmpdir" && key === "tmpdir") {
    return "os";
  }
  return target === "os" && key === "default" ? "namespace" : undefined;
};

const memberKey = (node: MemberExpressionNode): string | undefined =>
  node.computed !== true && isIdentifier(node.property)
    ? node.property.name
    : staticString(node.property);

/**
 * Resolve the callee back to tmpdir, or its receiver back to the OS module.
 * Walk initializers iteratively, so generated chains fit on the call stack.
 */
const callsTmpdir = (
  source: SourceCode,
  callee: AstNode | undefined
): boolean => {
  const seen = new Set<Definition>();
  let target: Origin | undefined = "tmpdir";
  let node = unwrapExpr(callee);
  while (node !== undefined && target !== undefined) {
    if (isMemberExpression(node)) {
      target = receiver(target, memberKey(node));
      node = unwrapExpr(node.object);
      continue;
    }
    if (!isIdentifier(node)) {
      return matches(target, loaded(source, node));
    }
    const binding = definition(source, node);
    if (binding?.type === "ImportBinding") {
      return matches(target, imported(binding));
    }
    if (binding?.type !== "Variable" || seen.has(binding)) {
      return false;
    }
    seen.add(binding);
    const { id, init } = binding.node;
    if (!isIdentifier(id)) {
      target = receiver(target, destructuredKey(id, node.name));
    }
    node = unwrapExpr(init);
  }
  return false;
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
        if (callsTmpdir(context.sourceCode, node.callee)) {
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
