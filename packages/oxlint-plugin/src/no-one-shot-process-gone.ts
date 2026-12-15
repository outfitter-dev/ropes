import {
  isCallExpression,
  isFunctionLike,
  isIdentifier,
  isLiteral,
  isMemberExpression,
  unwrapExpr,
} from "./ast-helpers.ts";
import type { CallSite } from "./process-callbacks.ts";
import {
  bindCall,
  invokedFunction,
  isNode,
  isRuntimeName,
  valueAt,
} from "./process-callbacks.ts";
import type {
  AstNode,
  CallExpressionNode,
  FunctionLikeNode,
  Rule,
} from "./types.ts";

const isProcessKillZero = (
  site: CallSite,
  call: CallExpressionNode
): boolean => {
  const callee = unwrapExpr(call.callee);
  if (
    !isMemberExpression(callee) ||
    callee.computed === true ||
    !isIdentifier(callee.property) ||
    callee.property.name !== "kill"
  ) {
    return false;
  }
  const signal = valueAt(site, call.arguments?.[1]);
  return (
    isLiteral(signal) &&
    signal.value === 0 &&
    isRuntimeName(site, callee.object, "process")
  );
};

const expectedCallback = (
  site: CallSite,
  call: CallExpressionNode
): AstNode | undefined => {
  const callee = unwrapExpr(call.callee);
  if (
    !isMemberExpression(callee) ||
    callee.computed === true ||
    !isIdentifier(callee.property) ||
    (callee.property.name !== "toThrow" &&
      callee.property.name !== "toThrowError")
  ) {
    return undefined;
  }
  const receiver = unwrapExpr(callee.object);
  return isCallExpression(receiver) &&
    isRuntimeName(site, receiver.callee, "expect")
    ? receiver.arguments?.[0]
    : undefined;
};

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

// Traverse evaluated expressions iteratively. Enter nested functions only
// through calls, so declaring or returning a probe does not trigger this rule.
const invokesProbe = (root: CallSite, assertion: FunctionLikeNode): boolean => {
  const pending: { node: AstNode; site: CallSite }[] = [];
  const visited = new Map<FunctionLikeNode, Set<string>>();
  const enqueue = (
    site: CallSite,
    fn: FunctionLikeNode,
    args: readonly AstNode[]
  ) => {
    const { defaults, local } = bindCall(site, fn, args);
    // Revisit for a new value at a parameter, not every permutation of
    // arguments in a recursive call graph.
    const known = visited.get(fn) ?? new Set<string>();
    const before = known.size;
    known.add("called");
    for (const [binding, value] of local.parameters) {
      known.add(`${binding.name}=${value.range[0]}`);
    }
    for (const node of defaults) {
      known.add(`default:${node.range[0]}`);
    }
    if (known.size === before) {
      return;
    }
    visited.set(fn, known);
    for (const node of defaults) {
      pending.push({ node, site: local });
    }
    // Invoking a generator initializes its parameters but defers its body.
    if (fn.generator !== true && fn.body !== undefined) {
      pending.push({ node: fn.body, site: local });
    }
  };
  enqueue(root, assertion, []);
  while (pending.length > 0) {
    const next = pending.pop();
    if (!next || isFunctionLike(next.node)) {
      continue;
    }
    const { node, site } = next;
    if (isCallExpression(node)) {
      if (isProcessKillZero(site, node)) {
        return true;
      }
      const invoked = invokedFunction(site, node.callee);
      if (invoked) {
        enqueue(invoked.site, invoked.fn, node.arguments ?? []);
      }
    }
    for (const child of childrenOf(node)) {
      pending.push({ node: child, site });
    }
  }
  return false;
};

export const noOneShotProcessGoneRule: Rule = {
  create(context) {
    const site: CallSite = {
      parameters: new Map(),
      source: context.sourceCode,
    };
    return {
      CallExpression(node) {
        const arg = expectedCallback(site, node);
        if (arg === undefined) {
          return;
        }
        const assertion = invokedFunction(site, arg);
        if (assertion && invokesProbe(assertion.site, assertion.fn)) {
          context.report({ messageId: "oneShotProcessGone", node });
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow one-shot process-exit assertions in favor of polling helpers.",
    },
    messages: {
      oneShotProcessGone:
        "Avoid a one-shot `process.kill(pid, 0)` in a throw assertion. Poll until ESRCH or a deadline to avoid teardown races.",
    },
    schema: [],
    type: "problem",
  },
};
