import {
  isCallExpression,
  isFunctionLike,
  isIdentifier,
  isSpreadElement,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import { bindingOf } from "./bindings.ts";
import type {
  AstNode,
  Binding,
  FunctionLikeNode,
  RuleContext,
} from "./types.ts";

export interface CallSite {
  readonly source: RuleContext["sourceCode"];
  readonly parameters: ReadonlyMap<Binding, AstNode>;
  readonly owner?: FunctionLikeNode;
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
): AstNode | undefined => {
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
    if (definition?.type !== "Variable" || !isIdentifier(definition.node.id)) {
      return undefined;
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
  if (!isIdentifier(node)) {
    return false;
  }
  const def = bindingOf(site.source, node)?.defs[0];
  if (!def) {
    return node.name === name;
  }
  if (def.type !== "ImportBinding" || !("source" in def.parent)) {
    return false;
  }
  const mod = staticString(def.parent.source);
  const imported = "imported" in def.node ? def.node.imported?.name : undefined;
  if (name === "process") {
    return (
      (mod === "node:process" || mod === "process") &&
      (imported === undefined || imported === "default")
    );
  }
  return (
    mod !== undefined &&
    testModules.has(mod) &&
    (imported === "expect" ||
      (mod === "expect" && def.node.type === "ImportDefaultSpecifier"))
  );
};

const isUndefined = (site: CallSite, input: AstNode): boolean => {
  const value = valueAt(site, input);
  return (
    (isIdentifier(value) &&
      value.name === "undefined" &&
      bindingOf(site.source, value)?.defs[0] === undefined) ||
    (value?.type === "UnaryExpression" &&
      "operator" in value &&
      value.operator === "void")
  );
};

export const bindCall = (
  site: CallSite,
  fn: FunctionLikeNode,
  args: readonly AstNode[]
) => {
  const outer = site.owner;
  const nested =
    outer !== undefined &&
    fn.range[0] > outer.range[0] &&
    fn.range[1] <= outer.range[1];
  const parameters = new Map<Binding, AstNode>(nested ? site.parameters : []);
  const local = { owner: fn, parameters, source: site.source };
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
      const value = valueAt(supplied === arg ? site : local, supplied);
      if (binding && value) {
        parameters.set(binding, value);
      }
    }
  }
  return { defaults, local };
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
      const result = valueAt(local, factory.body);
      if (isFunctionLike(result)) {
        return { fn: result, site: local };
      }
    }
  }
  return undefined;
};
