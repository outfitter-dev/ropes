import ts from "typescript-parser";

import {
  literalProperty,
  location,
  parseSource,
  text,
} from "./javascript-ast.ts";
import {
  exportedValue,
  metadataIsLocal,
} from "./javascript-message-bindings.ts";
import type { DeclaredMessages, PluginRule } from "./javascript-types.ts";

const metadataObject = (input: ts.Expression | undefined) => {
  let meta = input;
  if (
    meta !== undefined &&
    ts.isCallExpression(meta) &&
    ts.isPropertyAccessExpression(meta.expression) &&
    ts.isIdentifier(meta.expression.expression) &&
    meta.expression.expression.text === "Object" &&
    meta.expression.name.text === "freeze" &&
    meta.arguments.length === 1
  ) {
    [meta] = meta.arguments;
  }
  return meta !== undefined && ts.isObjectLiteralExpression(meta)
    ? meta
    : undefined;
};

/** Resolve a closed, local metadata declaration without loading the rule. */
export const declaredMessages = (rule: PluginRule): DeclaredMessages => {
  const source = parseSource(rule.file);
  const value = exportedValue(source);
  const unknown: DeclaredMessages = { keys: [], status: "unknown" };
  if (value === undefined || !ts.isObjectLiteralExpression(value)) {
    return unknown;
  }
  const rawMeta = literalProperty(value, "meta");
  if (
    !metadataIsLocal(
      source,
      rawMeta !== undefined && ts.isCallExpression(rawMeta)
    )
  ) {
    return unknown;
  }
  const meta = metadataObject(rawMeta);
  if (meta === undefined) {
    return unknown;
  }
  const closed = meta.properties.every(
    (item) =>
      ts.isPropertyAssignment(item) &&
      !ts.isComputedPropertyName(item.name) &&
      (ts.isIdentifier(item.name) ? item.name.text : text(item.name)) !==
        "__proto__"
  );
  const messages = literalProperty(meta, "messages");
  if (
    closed &&
    !meta.properties.some(
      (item) =>
        (item.name !== undefined && ts.isIdentifier(item.name)
          ? item.name.text
          : text(item.name)) === "messages"
    )
  ) {
    return { keys: [], status: "known" };
  }
  if (messages === undefined || !ts.isObjectLiteralExpression(messages)) {
    return unknown;
  }
  const keys: DeclaredMessages["keys"] = [];
  for (const item of messages.properties) {
    if (
      !ts.isPropertyAssignment(item) ||
      ts.isComputedPropertyName(item.name)
    ) {
      return unknown;
    }
    let id = text(item.name);
    if (ts.isNumericLiteral(item.name)) {
      id = String(Number(item.name.text));
    }
    if (ts.isIdentifier(item.name)) {
      id = item.name.text;
    }
    if (
      text(item.initializer) === undefined ||
      id === undefined ||
      id === "__proto__" ||
      keys.some((key) => key.id === id)
    ) {
      return unknown;
    }
    keys.push({ id, location: location(rule.file, item.name) });
  }
  return { keys, status: "known" };
};
