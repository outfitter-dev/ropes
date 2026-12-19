import {
  isCallExpression,
  isFunctionLike,
  isIdentifier,
  isMemberExpression,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { stableValue } from "./bindings.ts";
import type { GitCall } from "./git-launcher.ts";
import { apiMember, isGitShellText } from "./git-launcher.ts";
import type {
  AstNode,
  CallExpressionNode,
  TaggedTemplateNode,
} from "./types.ts";

const setters = new Set(["env", "cwd", "quiet", "nothrow", "throws"]);
const terminals = new Set([
  "text",
  "json",
  "bytes",
  "blob",
  "arrayBuffer",
  "lines",
  "then",
  "catch",
  "finally",
  "run",
]);
const methodName = (node: AstNode | undefined): string | undefined => {
  if (!isMemberExpression(node)) {
    return undefined;
  }
  return node.computed !== true && isIdentifier(node.property)
    ? node.property.name
    : staticString(node.property);
};

const shellReceiver = (
  source: Source,
  input: AstNode | undefined
): AstNode | "tag" | undefined => {
  let node = stableValue(source, input);
  const seen = new Set<AstNode>();
  while (isCallExpression(node)) {
    const callee = unwrapExpr(node.callee);
    if (
      !isMemberExpression(callee) ||
      !setters.has(methodName(callee) ?? "") ||
      seen.has(node)
    ) {
      return undefined;
    }
    seen.add(node);
    node = stableValue(source, callee.object);
  }
  if (node?.type === "TaggedTemplateExpression") {
    return node;
  }
  return apiMember(source, node, "bun") === "$" ? "tag" : undefined;
};

interface Scope {
  readonly owner: AstNode;
  readonly arm: AstNode | undefined;
}
const conditional = new Set([
  "IfStatement",
  "ConditionalExpression",
  "LogicalExpression",
  "SwitchCase",
  "WhileStatement",
  "ForStatement",
  "ForOfStatement",
  "ForInStatement",
  "TryStatement",
  "CatchClause",
]);
const scopeOf = (node: AstNode): Scope => {
  let owner = node;
  let arm: AstNode | undefined;
  while (owner.parent && !isFunctionLike(owner)) {
    if (conditional.has(owner.parent.type)) {
      arm ??= owner.parent.type === "SwitchCase" ? owner.parent : owner;
    }
    owner = owner.parent;
  }
  return { arm, owner };
};
interface Setting extends GitCall {
  readonly scope: Scope;
}

// A setter in an optional branch cannot establish a safe environment outside
// it. Ignore writes from a separate function whose execution is unknown.
const effective = (
  setting: Setting | undefined,
  scope: Scope
): AstNode | undefined =>
  !setting?.scope.arm || setting.scope.arm === scope.arm
    ? setting?.env
    : undefined;

// Bun's imported $ and Bun.$ share a mutable default. Each invocation snapshots
// that default. Only setters on the returned command can then change it.
export const gitShell = (
  source: Source,
  check: (node: AstNode, call: GitCall) => void
) => {
  const defaults = new WeakMap<AstNode, Setting>();
  const commands = new Map<AstNode, Setting>();
  const finish = (node: AstNode) => {
    const command = commands.get(node);
    if (command) {
      check(node, command);
      commands.delete(node);
    }
  };
  return {
    "AwaitExpression:exit"(node: AstNode & { readonly argument: AstNode }) {
      const command = shellReceiver(source, node.argument);
      if (
        command !== undefined &&
        command !== "tag" &&
        commands.get(command)?.scope.owner === scopeOf(node).owner
      ) {
        finish(command);
      }
    },
    "CallExpression:exit"(node: CallExpressionNode) {
      const callee = unwrapExpr(node.callee);
      const method = methodName(callee);
      if (
        !isMemberExpression(callee) ||
        method === undefined ||
        (method !== "env" && !terminals.has(method))
      ) {
        return;
      }
      const scope = scopeOf(node);
      const receiver = shellReceiver(source, callee.object);
      if (receiver === undefined) {
        if (method === "env") {
          defaults.delete(scope.owner);
          for (const [key, command] of commands) {
            if (command.scope.owner === scope.owner) {
              commands.set(key, { env: undefined, scope: command.scope });
            }
          }
        }
        return;
      }
      const setting = { env: node.arguments?.[0], scope };
      if (receiver === "tag") {
        if (method === "env") {
          defaults.set(scope.owner, setting);
        }
        return;
      }
      const command = commands.get(receiver);
      if (command?.scope.owner !== scope.owner) {
        return;
      }
      if (method === "env") {
        commands.set(receiver, {
          env: effective(setting, command.scope),
          scope: command.scope,
        });
      } else {
        finish(receiver);
      }
    },
    "Program:exit"() {
      for (const [node, command] of commands) {
        check(node, command);
      }
    },
    "TaggedTemplateExpression:exit"(node: TaggedTemplateNode) {
      if (
        !isGitShellText(node.quasi) ||
        shellReceiver(source, node.tag) !== "tag"
      ) {
        return;
      }
      const scope = scopeOf(node);
      commands.set(node, {
        env: effective(defaults.get(scope.owner), scope),
        scope,
      });
    },
  };
};
