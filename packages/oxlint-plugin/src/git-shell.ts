import {
  isCallExpression,
  isIdentifier,
  isMemberExpression,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { stableValue } from "./bindings.ts";
import type { GitCall } from "./git-launcher.ts";
import { apiMember, isGitShellText } from "./git-launcher.ts";
import type { AstNode, TaggedTemplateNode } from "./types.ts";

const chainMethods = new Set(["env", "cwd", "quiet", "nothrow", "throws"]);
const methodName = (node: AstNode | undefined): string | undefined => {
  if (!isMemberExpression(node)) {
    return undefined;
  }
  const name =
    node.computed !== true && isIdentifier(node.property)
      ? node.property.name
      : staticString(node.property);
  return name !== undefined && chainMethods.has(name) ? name : undefined;
};

// Traverse the tag backwards. An explicit env() resets an earlier default,
// so distinguish that reset from never seeing the method.
const defaults = (source: Source, tag: AstNode): GitCall | undefined => {
  let current = stableValue(source, tag);
  let chosen: GitCall | undefined;
  const seen = new Set<AstNode>();
  while (isCallExpression(current)) {
    const callee = unwrapExpr(current.callee);
    const method = methodName(callee);
    if (
      method === undefined ||
      !isMemberExpression(callee) ||
      seen.has(current)
    ) {
      return undefined;
    }
    seen.add(current);
    if (method === "env" && !chosen) {
      chosen = { env: current.arguments?.[0] };
    }
    current = stableValue(source, callee.object);
  }
  if (apiMember(source, current, "bun") !== "$") {
    return undefined;
  }
  return chosen ?? { env: undefined };
};

export const gitShell = (
  source: Source,
  node: TaggedTemplateNode
): GitCall | undefined => {
  if (!isGitShellText(node.quasi)) {
    return undefined;
  }
  let effective = defaults(source, node.tag);
  if (!effective) {
    return undefined;
  }
  // The methods chained on the command run in source order. The last env
  // wins even when a preceding call used a sanitized default.
  let receiver: AstNode = node;
  while (receiver.parent) {
    const access = receiver.parent;
    if (
      access.type === "ChainExpression" ||
      access.type === "TSAsExpression" ||
      access.type === "TSNonNullExpression" ||
      access.type === "ParenthesizedExpression"
    ) {
      receiver = access;
      continue;
    }
    const call = access.parent;
    const method = methodName(access);
    if (
      method === undefined ||
      !isMemberExpression(access) ||
      access.object !== receiver ||
      !isCallExpression(call) ||
      call.callee !== access
    ) {
      break;
    }
    if (method === "env") {
      effective = { env: call.arguments?.[0] };
    }
    receiver = call;
  }
  return effective;
};
