import {
  isCallExpression,
  isClassLike,
  isFunctionLike,
} from "./ast-helpers.ts";
import { bindCall, isBlock } from "./process-callbacks.ts";
import type { CallSite } from "./process-conditions.ts";
import {
  conditionalChildren,
  isNode,
  knownCondition,
  selectedValue,
} from "./process-conditions.ts";
import type {
  AstNode,
  ClassLikeNode,
  FunctionLikeNode,
  MethodDefinitionNode,
} from "./types.ts";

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

const isMethodDefinition = (node: AstNode): node is MethodDefinitionNode =>
  node.type === "MethodDefinition";

const classConstructor = (
  node: ClassLikeNode
): FunctionLikeNode | undefined => {
  for (const member of node.body?.body ?? []) {
    if (
      isMethodDefinition(member) &&
      member.kind === "constructor" &&
      isFunctionLike(member.value)
    ) {
      return member.value;
    }
  }
  return undefined;
};

const resolvedCallee = (
  site: CallSite,
  input: AstNode | undefined
): { node: AstNode; site: CallSite } | undefined => {
  const callee = selectedValue(site, input);
  if (callee === null || callee === undefined) {
    return undefined;
  }
  // A direct factory call can return a callback or constructor. Only enter it
  // if this result is itself invoked or passed to a throw assertion.
  if (isCallExpression(callee)) {
    const factory = selectedValue(site, callee.callee);
    if (
      isFunctionLike(factory) &&
      factory.async !== true &&
      factory.generator !== true
    ) {
      const { local } = bindCall(site, factory, callee.arguments ?? []);
      const result = selectedValue(local, returnedValue(factory.body));
      if (result !== null && result !== undefined) {
        return { node: result, site: local };
      }
    }
  }
  return { node: callee, site };
};

export const invokedFunction = (
  site: CallSite,
  input: AstNode | undefined
): { fn: FunctionLikeNode; site: CallSite } | undefined => {
  const target = resolvedCallee(site, input);
  return target && isFunctionLike(target.node)
    ? { fn: target.node, site: target.site }
    : undefined;
};

export const invokedConstructor = (
  site: CallSite,
  input: AstNode | undefined
): { fn: FunctionLikeNode; site: CallSite } | undefined => {
  const target = resolvedCallee(site, input);
  if (!target) {
    return undefined;
  }
  if (isClassLike(target.node)) {
    const ctor = classConstructor(target.node);
    return ctor ? { fn: ctor, site: target.site } : undefined;
  }
  return isFunctionLike(target.node) &&
    target.node.type !== "ArrowFunctionExpression" &&
    target.node.async !== true &&
    target.node.generator !== true
    ? { fn: target.node, site: target.site }
    : undefined;
};
