import {
  isIdentifier,
  isMemberExpression,
  staticString,
} from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { bindingOf, stableValue } from "./bindings.ts";
import { moduleReference } from "./module-reference.ts";
import type { AstNode } from "./types.ts";

type Family = "fs" | "path";
const moduleFamily = (name: string): Family | undefined => {
  if (/^(?:node:)?path(?:\/(?:posix|win32))?$/u.test(name)) {
    return "path";
  }
  if (/^(?:node:)?fs(?:\/promises)?$/u.test(name)) {
    return "fs";
  }
  return undefined;
};

const variant = (
  family: Family | undefined,
  name: string | undefined
): boolean =>
  family === "path"
    ? name === "win32" || name === "posix"
    : family === "fs" && name === "promises";

const namespace = (
  source: Source,
  node: AstNode | undefined
): Family | undefined => {
  if (!node) {
    return undefined;
  }
  if (isIdentifier(node) && bindingOf(source, node)?.defs[0] === undefined) {
    return node.name === "fs" || node.name === "path" ? node.name : undefined;
  }
  const ref = moduleReference(source, node);
  if (!ref) {
    return undefined;
  }
  const family = moduleFamily(ref.module);
  return ref.member === undefined ||
    ref.member === "default" ||
    variant(family, ref.member)
    ? family
    : undefined;
};

const receiver = (
  source: Source,
  input: AstNode | undefined
): Family | undefined => {
  const node = stableValue(source, input);
  if (
    isMemberExpression(node) &&
    node.computed !== true &&
    isIdentifier(node.property)
  ) {
    const family = namespace(source, stableValue(source, node.object));
    return variant(family, node.property.name) ? family : undefined;
  }
  return namespace(source, node);
};

const supported = (
  family: Family | undefined,
  name: string | undefined
): string | undefined => {
  if (!family || name === undefined) {
    return undefined;
  }
  if (family === "fs") {
    return name === "realpath" || name === "realpathSync" ? name : undefined;
  }
  return name;
};

// Bare calls keep the rule useful in snippets. A lexical declaration takes
// precedence over the spelling, so a local or foreign API is never a fallback.
export const pathApi = (
  source: Source,
  input: AstNode | undefined
): string | undefined => {
  const node = stableValue(source, input);
  if (isIdentifier(node)) {
    if (bindingOf(source, node)?.defs[0] === undefined) {
      return node.name;
    }
    const ref = moduleReference(source, node);
    return ref && supported(moduleFamily(ref.module), ref.member);
  }
  if (!isMemberExpression(node)) {
    return undefined;
  }
  const name =
    node.computed !== true && isIdentifier(node.property)
      ? node.property.name
      : staticString(node.property);
  return supported(receiver(source, node.object), name);
};
