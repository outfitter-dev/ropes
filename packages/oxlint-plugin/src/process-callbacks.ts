import {
  isCallExpression,
  isFunctionLike,
  isIdentifier,
  isSpreadElement,
  unwrapExpr,
} from "./ast-helpers.ts";
import { bindingOf } from "./bindings.ts";
import { moduleReference } from "./module-reference.ts";
import type {
  AstNode,
  Binding,
  FunctionLikeNode,
  RuleContext,
} from "./types.ts";

export interface CallSite {
  readonly source: RuleContext["sourceCode"];
  // A missing entry means unknown. Null means definitely omitted.
  readonly parameters: ReadonlyMap<Binding, AstNode | null>;
}

export const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

// Only follow a stable local value. Overload signatures share one binding
// with their implementation but have no executable body of their own.
export const valueAt = (
  site: CallSite,
  input: AstNode | undefined
): AstNode | null | undefined => {
  let node = unwrapExpr(input);
  const seen = new Set<Binding>();
  while (isIdentifier(node)) {
    const binding = bindingOf(site.source, node);
    if (!binding || binding.defs.length === 0) {
      return node;
    }
    if (
      seen.has(binding) ||
      binding.references.some((r) => r.isWrite() && r.init !== true)
    ) {
      return undefined;
    }
    seen.add(binding);
    const definitions = binding.defs.filter(
      (d) => d.type !== "FunctionName" || d.node.type !== "TSDeclareFunction"
    );
    const [definition] = definitions;
    if (definitions.length !== 1) {
      return undefined;
    }
    if (definition?.type === "Parameter") {
      return site.parameters.get(binding);
    }
    if (definition?.type === "ImportBinding") {
      return node;
    }
    if (definition?.type === "FunctionName") {
      return definition.node;
    }
    if (definition?.type !== "Variable") {
      return undefined;
    }
    if (!isIdentifier(definition.node.id)) {
      return node;
    }
    node = unwrapExpr(definition.node.init);
  }
  return node;
};

const testModules = new Set([
  "bun:test",
  "vitest",
  "@jest/globals",
  "expect",
  "@playwright/test",
]);

export const isRuntimeName = (
  site: CallSite,
  input: AstNode | undefined,
  name: "expect" | "process"
): boolean => {
  const node = valueAt(site, input);
  if (!node) {
    return false;
  }
  if (
    isIdentifier(node) &&
    bindingOf(site.source, node)?.defs[0] === undefined
  ) {
    return node.name === name;
  }
  const ref = moduleReference(site.source, node);
  if (!ref) {
    return false;
  }
  if (name === "process") {
    return (
      (ref.module === "node:process" || ref.module === "process") &&
      (ref.member === undefined || ref.member === "default")
    );
  }
  return (
    testModules.has(ref.module) &&
    (ref.member === "expect" ||
      (ref.module === "expect" &&
        (ref.member === "default" || ref.member === undefined)))
  );
};

const isUndefined = (site: CallSite, input: AstNode): boolean => {
  const value = valueAt(site, input);
  return (
    value === null ||
    (isIdentifier(value) &&
      value.name === "undefined" &&
      bindingOf(site.source, value)?.defs[0] === undefined) ||
    (value?.type === "UnaryExpression" &&
      "operator" in value &&
      value.operator === "void")
  );
};

const capturedParameters = (site: CallSite, fn: FunctionLikeNode) => {
  const parameters = new Map<Binding, AstNode | null>();
  // A sibling call can still capture an enclosing function's parameters.
  // Discard only bindings from outside the callee's lexical ancestry.
  for (const [binding, value] of site.parameters) {
    const [def] = binding.defs;
    if (
      def?.type === "Parameter" &&
      def.node.range[0] < fn.range[0] &&
      def.node.range[1] >= fn.range[1]
    ) {
      parameters.set(binding, value);
    }
  }
  return parameters;
};

export const bindCall = (
  site: CallSite,
  fn: FunctionLikeNode,
  args: readonly AstNode[]
) => {
  const parameters = capturedParameters(site, fn);
  const local = { parameters, source: site.source };
  const defaults: AstNode[] = [];
  for (const [index, param] of (fn.params ?? []).entries()) {
    const arg = args[index];
    if (isSpreadElement(arg)) {
      break;
    }
    let name = param;
    let supplied = arg;
    if (
      param.type === "AssignmentPattern" &&
      "left" in param &&
      isNode(param.left) &&
      "right" in param &&
      isNode(param.right)
    ) {
      name = param.left;
      if (arg === undefined || isUndefined(site, arg)) {
        defaults.push(param.right);
        supplied = param.right;
      }
    }
    if (isIdentifier(name)) {
      const binding = bindingOf(site.source, name);
      const value =
        supplied === undefined
          ? null
          : valueAt(supplied === arg ? site : local, supplied);
      if (binding && value !== undefined) {
        parameters.set(binding, value);
      }
    }
  }
  return { defaults, local };
};

export const isBlock = (
  node: AstNode | undefined
): node is AstNode & { readonly body: readonly AstNode[] } =>
  node?.type === "BlockStatement";

// A straight-line factory may name its returned callback before returning it.
// Leave factories with conditional exits or arbitrary statements unresolved.
const returnedValue = (body: AstNode | undefined): AstNode | undefined => {
  if (!isBlock(body)) {
    return body;
  }
  for (const step of body.body) {
    if (
      step.type === "ReturnStatement" &&
      "argument" in step &&
      isNode(step.argument)
    ) {
      return step.argument;
    }
    if (
      step.type !== "VariableDeclaration" &&
      step.type !== "FunctionDeclaration"
    ) {
      return undefined;
    }
  }
  return undefined;
};

export const invokedFunction = (
  site: CallSite,
  input: AstNode | undefined
): { fn: FunctionLikeNode; site: CallSite } | undefined => {
  const callee = valueAt(site, input);
  if (isFunctionLike(callee)) {
    return { fn: callee, site };
  }
  // A direct factory call can return a callback. Only enter that callback
  // if this result is itself called or passed to a throw assertion.
  if (isCallExpression(callee)) {
    const factory = valueAt(site, callee.callee);
    if (
      isFunctionLike(factory) &&
      factory.async !== true &&
      factory.generator !== true
    ) {
      const { local } = bindCall(site, factory, callee.arguments ?? []);
      const result = valueAt(local, returnedValue(factory.body));
      if (isFunctionLike(result)) {
        return { fn: result, site: local };
      }
    }
  }
  return undefined;
};
