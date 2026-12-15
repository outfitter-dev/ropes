import { isLiteral, isFunctionLike, isCallExpression } from "./ast-helpers.ts";
import type { CallSite } from "./process-callbacks.ts";
import { bindCall, isBlock, isNode, valueAt } from "./process-callbacks.ts";
import type { AstNode, FunctionLikeNode } from "./types.ts";

const childrenOf = (node: AstNode): AstNode[] => {
  const children: AstNode[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (Array.isArray(value)) {
      for (const child of value) {
        if (isNode(child)) {
          children.push(child);
        }
      }
    } else if (isNode(value)) {
      children.push(value);
    }
  }
  return children;
};

const shortCircuits = (operator: unknown, value: unknown): boolean => {
  const truthy = Boolean(value);
  if (operator === "&&") {
    return !truthy;
  }
  if (operator === "||") {
    return truthy;
  }
  return value !== undefined && value !== null;
};

const knownCondition = (site: CallSite, node: AstNode): boolean | undefined => {
  const value = valueAt(site, node);
  return value === null || isLiteral(value) ? Boolean(value?.value) : undefined;
};

const conditionalChildren = (
  site: CallSite,
  node: AstNode
): AstNode[] | undefined => {
  if (
    (node.type === "IfStatement" || node.type === "ConditionalExpression") &&
    "test" in node &&
    isNode(node.test) &&
    "consequent" in node &&
    "alternate" in node
  ) {
    const truthy = knownCondition(site, node.test);
    if (truthy !== undefined) {
      const branch = truthy ? node.consequent : node.alternate;
      return isNode(branch) ? [node.test, branch] : [node.test];
    }
  }
  if (
    node.type === "LogicalExpression" &&
    "left" in node &&
    isNode(node.left) &&
    "operator" in node
  ) {
    const left = valueAt(site, node.left);
    if (
      (left === null || isLiteral(left)) &&
      "right" in node &&
      isNode(node.right)
    ) {
      return shortCircuits(node.operator, left?.value)
        ? [node.left]
        : [node.left, node.right];
    }
  }
  return undefined;
};

const terminators = new Set([
  "BreakStatement",
  "ContinueStatement",
  "ReturnStatement",
  "ThrowStatement",
]);

export const evaluatedChildren = (site: CallSite, node: AstNode): AstNode[] => {
  if (isBlock(node)) {
    const last = node.body.findIndex((step) => terminators.has(step.type));
    return node.body.slice(0, last === -1 ? undefined : last + 1);
  }
  if (
    (node.type === "WhileStatement" || node.type === "ForStatement") &&
    "test" in node &&
    isNode(node.test) &&
    knownCondition(site, node.test) === false
  ) {
    return "init" in node && isNode(node.init)
      ? [node.init, node.test]
      : [node.test];
  }
  return conditionalChildren(site, node) ?? childrenOf(node);
};

// Calls outside cycles need their complete argument tuple. Combining
// separately seen values can skip an invocation that actually fires a probe.
// On a recursive edge, expand only when a parameter gains a new value.
export const callHistory = () => {
  const visited = new Map<FunctionLikeNode, Set<string>>();
  const active = new Map<FunctionLikeNode, number>();
  return {
    enter(fn: FunctionLikeNode, site: CallSite, defaults: readonly AstNode[]) {
      const inputs = defaults.map((node) => `default:${node.range[0]}`);
      for (const [binding, value] of site.parameters) {
        const [def] = binding.defs;
        if (def?.type === "Parameter") {
          inputs.push(`${def.name.range[0]}=${value?.range[0] ?? "omitted"}`);
        }
      }
      const tuple = `call:${inputs.join(",")}`;
      const known = visited.get(fn) ?? new Set<string>();
      const depth = active.get(fn) ?? 0;
      if (
        known.has(tuple) ||
        (depth > 0 && inputs.every((input) => known.has(input)))
      ) {
        return false;
      }
      known.add(tuple);
      for (const input of inputs) {
        known.add(input);
      }
      visited.set(fn, known);
      active.set(fn, depth + 1);
      return true;
    },
    leave(fn: FunctionLikeNode) {
      active.set(fn, (active.get(fn) ?? 1) - 1);
    },
  };
};

// The last evaluated operand supplies the value of a conditional or logical
// expression. Unknown choices provide no evidence of a particular callback.
const selectedCallback = (
  site: CallSite,
  input: AstNode | undefined
): AstNode | null | undefined => {
  let value = valueAt(site, input);
  const seen = new Set<AstNode>();
  while (
    value?.type === "ConditionalExpression" ||
    value?.type === "LogicalExpression"
  ) {
    if (seen.has(value)) {
      return undefined;
    }
    seen.add(value);
    const evaluated = conditionalChildren(site, value);
    value = valueAt(site, evaluated?.at(-1));
  }
  return value;
};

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
  const callee = selectedCallback(site, input);
  if (isFunctionLike(callee)) {
    return { fn: callee, site };
  }
  // A direct factory call can return a callback. Only enter that callback
  // if this result is itself called or passed to a throw assertion.
  if (isCallExpression(callee)) {
    const factory = selectedCallback(site, callee.callee);
    if (
      isFunctionLike(factory) &&
      factory.async !== true &&
      factory.generator !== true
    ) {
      const { local } = bindCall(site, factory, callee.arguments ?? []);
      const result = selectedCallback(local, returnedValue(factory.body));
      if (isFunctionLike(result)) {
        return { fn: result, site: local };
      }
    }
  }
  return undefined;
};
