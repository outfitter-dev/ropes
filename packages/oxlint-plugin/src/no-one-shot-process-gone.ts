import {
  isCallExpression,
  isFunctionLike,
  isIdentifier,
  isLiteral,
  isMemberExpression,
  unwrapExpr,
} from "./ast-helpers.ts";
import type {
  AstNode,
  CallExpressionNode,
  FunctionLikeNode,
  Rule,
} from "./types.ts";

const isProcessKillZero = (node: AstNode | null | undefined): boolean => {
  const expr = unwrapExpr(node);
  if (!isCallExpression(expr)) {
    return false;
  }
  const callee = unwrapExpr(expr.callee);
  if (
    !isMemberExpression(callee) ||
    callee.computed === true ||
    !isIdentifier(callee.object) ||
    callee.object.name !== "process" ||
    !isIdentifier(callee.property) ||
    callee.property.name !== "kill"
  ) {
    return false;
  }
  const signalArg = unwrapExpr(expr.arguments?.[1]);
  return isLiteral(signalArg) && signalArg.value === 0;
};

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

const containsProcessKillZero = (
  node: AstNode | null | undefined,
  depth = 0
): boolean => {
  if (node === null || node === undefined || depth > 12) {
    return false;
  }
  if (isProcessKillZero(node)) {
    return true;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isAstNode(item) && containsProcessKillZero(item, depth + 1)) {
          return true;
        }
      }
    } else if (isAstNode(value) && containsProcessKillZero(value, depth + 1)) {
      return true;
    }
  }
  return false;
};

const isExpectToThrow = (node: CallExpressionNode): AstNode | undefined => {
  const callee = unwrapExpr(node.callee);
  if (
    !isMemberExpression(callee) ||
    callee.computed === true ||
    !isIdentifier(callee.property) ||
    callee.property.name !== "toThrow"
  ) {
    return undefined;
  }
  const receiver = unwrapExpr(callee.object);
  if (!isCallExpression(receiver)) {
    return undefined;
  }
  const expectCallee = unwrapExpr(receiver.callee);
  if (!isIdentifier(expectCallee) || expectCallee.name !== "expect") {
    return undefined;
  }
  return receiver.arguments?.[0];
};

/**
 * Flags one-shot `expect(() => process.kill(pid, 0)).toThrow()` assertions.
 * After killing a process group, OS scheduling can briefly report descendants
 * as alive; poll until ESRCH or deadline instead.
 */
export const noOneShotProcessGoneRule: Rule = {
  create(context) {
    const scopes: Map<string, AstNode | null>[] = [
      new Map<string, AstNode | null>(),
    ];

    const lookupFn = (name: string): AstNode | null | undefined => {
      for (let index = scopes.length - 1; index >= 0; index -= 1) {
        const scope = scopes[index];
        if (scope !== undefined && scope.has(name)) {
          return scope.get(name);
        }
      }
      return undefined;
    };

    const pushBlock = () => {
      scopes.push(new Map());
    };
    const pushFnScope = (node: FunctionLikeNode) => {
      const scope = new Map<string, AstNode | null>();
      for (const param of node.params ?? []) {
        if (isIdentifier(param)) {
          scope.set(param.name, null);
        }
      }
      scopes.push(scope);
    };
    const popScope = () => {
      if (scopes.length > 1) {
        scopes.pop();
      }
    };

    const resolvesToKillZero = (arg: AstNode | undefined): boolean => {
      const expr = unwrapExpr(arg);
      if (expr === undefined) {
        return false;
      }
      if (isFunctionLike(expr)) {
        return containsProcessKillZero(expr.body);
      }
      if (isIdentifier(expr)) {
        const decl = lookupFn(expr.name);
        return (
          decl !== undefined && decl !== null && containsProcessKillZero(decl)
        );
      }
      return false;
    };

    return {
      ArrowFunctionExpression: pushFnScope,
      "ArrowFunctionExpression:exit": popScope,
      BlockStatement: pushBlock,
      "BlockStatement:exit": popScope,
      CallExpression(node) {
        const expectArg = isExpectToThrow(node);
        if (expectArg !== undefined && resolvesToKillZero(expectArg)) {
          context.report({ messageId: "oneShotProcessGone", node });
        }
      },
      FunctionDeclaration(node) {
        if (
          node.id !== null &&
          node.id !== undefined &&
          node.body !== undefined
        ) {
          scopes.at(-1)?.set(node.id.name, node.body);
        }
        pushFnScope(node);
      },
      "FunctionDeclaration:exit": popScope,
      FunctionExpression: pushFnScope,
      "FunctionExpression:exit": popScope,
      VariableDeclarator(node) {
        if (!isIdentifier(node.id)) {
          return;
        }
        const init = unwrapExpr(node.init);
        if (isFunctionLike(init) && init.body !== undefined) {
          scopes.at(-1)?.set(node.id.name, init.body);
        } else {
          scopes.at(-1)?.set(node.id.name, null);
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow one-shot `expect(() => process.kill(pid, 0)).toThrow()` assertions in favor of polling helpers.",
    },
    messages: {
      oneShotProcessGone:
        "Avoid one-shot `process.kill(pid, 0)` inside `expect(...).toThrow()`; poll until ESRCH (e.g. `expectProcessGone`) to avoid teardown races.",
    },
    schema: [],
    type: "problem",
  },
};
