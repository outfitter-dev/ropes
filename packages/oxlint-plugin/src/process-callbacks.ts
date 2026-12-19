import { isIdentifier, isSpreadElement } from "./ast-helpers.ts";
import { bindingOf } from "./bindings.ts";
import { moduleReference } from "./module-reference.ts";
import type { CallSite } from "./process-conditions.ts";
import { isNode, selectedValue } from "./process-conditions.ts";
import type { AstNode, Binding, FunctionLikeNode } from "./types.ts";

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
  const node = selectedValue(site, input);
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
  const value = selectedValue(site, input);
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
          : selectedValue(supplied === arg ? site : local, supplied);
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
