import {
  isCallExpression,
  isIdentifier,
  isMemberExpression,
  isObjectExpression,
  isProperty,
  isSpreadElement,
  propertyName,
  staticString,
} from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { bindingOf, stableValue } from "./bindings.ts";
import { moduleReference } from "./module-reference.ts";
import type { AstNode, PropertyNode } from "./types.ts";

// Visit properties from the right. A later assignment may replace an unknown
// spread. A later unknown spread or key defeats an earlier known value.
// Reusing a completed spread is harmless, but a cycle is ambiguous.
const spreadParts = function* spreadParts(
  source: Source,
  input: AstNode | undefined
): Generator<AstNode | undefined> {
  const pending: (AstNode | undefined | { leave: AstNode })[] = [input];
  const active = new Set<AstNode>();
  const complete = new Set<AstNode>();
  while (pending.length > 0) {
    const step = pending.pop();
    if (step && "leave" in step) {
      active.delete(step.leave);
      complete.add(step.leave);
      continue;
    }
    if (isProperty(step)) {
      yield step;
      continue;
    }
    const node = stableValue(
      source,
      isSpreadElement(step) ? step.argument : step
    );
    if (!isObjectExpression(node)) {
      yield node;
      continue;
    }
    if (active.has(node)) {
      yield;
      return;
    }
    if (complete.has(node)) {
      continue;
    }
    active.add(node);
    yield node;
    pending.push({ leave: node });
    for (const prop of node.properties ?? []) {
      pending.push(prop);
    }
  }
};

export const lastProperty = (
  source: Source,
  input: AstNode | undefined,
  name: string
): AstNode | undefined => {
  for (const part of spreadParts(source, input)) {
    if (isObjectExpression(part)) {
      continue;
    }
    if (!isProperty(part)) {
      return undefined;
    }
    const key = propertyName(part);
    if (key === undefined) {
      return undefined;
    }
    if (key === name) {
      return part.value;
    }
  }
  return undefined;
};

const sanitizerCall = (
  source: Source,
  callee: AstNode | undefined,
  names: ReadonlySet<string>
): boolean => {
  const node = stableValue(source, callee);
  if (isIdentifier(node)) {
    const def = bindingOf(source, node)?.defs[0];
    if (
      !def ||
      (def.type === "FunctionName" && def.node.type === "TSDeclareFunction")
    ) {
      return names.has(node.name);
    }
    const member = moduleReference(source, node)?.member;
    return (
      member !== undefined &&
      names.has(member === "default" ? node.name : member)
    );
  }
  if (
    isMemberExpression(node) &&
    node.computed !== true &&
    isIdentifier(node.property) &&
    names.has(node.property.name)
  ) {
    const receiver = stableValue(source, node.object);
    if (!receiver) {
      return false;
    }
    const ref = moduleReference(source, receiver);
    return (
      ref !== undefined &&
      (ref.member === undefined || ref.member === "default")
    );
  }
  return false;
};

// These cannot redirect Git's repository or index. Keep other GIT_* keys
// and non-literal pager commands outside the allowed set, including on Windows.
const safeOverride = (property: PropertyNode): boolean => {
  const name = propertyName(property)?.toUpperCase();
  if (name === undefined) {
    return false;
  }
  if (
    !name.startsWith("GIT_") ||
    /^GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)$/u.test(name)
  ) {
    return true;
  }
  const value = staticString(property.value);
  if (name === "GIT_PAGER") {
    return value === "cat";
  }
  return (
    (name === "GIT_NO_LAZY_FETCH" || name === "GIT_OPTIONAL_LOCKS") &&
    (value === "0" || value === "1")
  );
};

export const isSanitizedEnv = (
  source: Source,
  input: AstNode | undefined,
  names: ReadonlySet<string>
): boolean => {
  let found = false;
  for (const part of spreadParts(source, input)) {
    if (isCallExpression(part)) {
      if (!sanitizerCall(source, part.callee, names)) {
        return false;
      }
      found = true;
    } else if (isObjectExpression(part)) {
      if (part.properties?.some(isSpreadElement) !== true) {
        return false;
      }
    } else if (!isProperty(part) || !safeOverride(part)) {
      return false;
    }
  }
  return found;
};
