import {
  isCallExpression,
  isFunctionLike,
  isIdentifier,
  isLiteral,
  isMemberExpression,
  isNewExpression,
  unwrapExpr,
} from "./ast-helpers.ts";
import { bindCall, isRuntimeName } from "./process-callbacks.ts";
import type { CallSite } from "./process-conditions.ts";
import { selectedValue } from "./process-conditions.ts";
import {
  callHistory,
  evaluatedChildren,
  invokedConstructor,
  invokedFunction,
} from "./process-traversal.ts";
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
  const signal = selectedValue(site, call.arguments?.[1]);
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

// Traverse evaluated expressions iteratively. Enter nested functions only
// through calls, so declaring or returning a probe does not trigger this rule.
const invokesProbe = (root: CallSite, assertion: FunctionLikeNode): boolean => {
  const pending: (
    | { node: AstNode; site: CallSite }
    | { leave: FunctionLikeNode }
  )[] = [];
  const history = callHistory();
  const enqueue = (
    site: CallSite,
    fn: FunctionLikeNode,
    args: readonly AstNode[]
  ) => {
    const { defaults, local } = bindCall(site, fn, args);
    if (!history.enter(fn, local, defaults)) {
      return;
    }
    pending.push({ leave: fn });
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
    if (!next) {
      break;
    }
    if ("leave" in next) {
      history.leave(next.leave);
      continue;
    }
    if (isFunctionLike(next.node)) {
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
    } else if (isNewExpression(node)) {
      const invoked = invokedConstructor(site, node.callee);
      if (invoked) {
        enqueue(invoked.site, invoked.fn, node.arguments ?? []);
      }
    }
    for (const child of evaluatedChildren(site, node)) {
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
