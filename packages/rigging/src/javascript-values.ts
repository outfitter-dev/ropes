import path from "node:path";

import ts from "typescript-parser";

import { text } from "./javascript-ast.ts";

export interface StaticContext {
  values: Map<string, ts.Expression>;
  strings: Map<string, string>;
  directory: string;
  pathName: string;
}

/** Evaluate only literal strings, templates, path.join and local constants. */
export const stringValue = (
  node: ts.Expression | undefined,
  context: StaticContext,
  seen = new Set<string>()
): string | undefined => {
  if (!node) {
    return undefined;
  }
  const literal = text(node);
  if (literal !== undefined) {
    return literal;
  }
  if (ts.isIdentifier(node)) {
    const bound = context.strings.get(node.text);
    if (bound !== undefined) {
      return bound;
    }
    if (seen.has(node.text)) {
      return undefined;
    }
    const next = new Set(seen).add(node.text);
    return stringValue(context.values.get(node.text), context, next);
  }
  if (ts.isTemplateExpression(node)) {
    let result = node.head.text;
    for (const span of node.templateSpans) {
      const value = stringValue(span.expression, context, seen);
      if (value === undefined) {
        return undefined;
      }
      result += value + span.literal.text;
    }
    return result;
  }
  if (
    ts.isPropertyAccessExpression(node) &&
    node.expression.kind === ts.SyntaxKind.MetaProperty &&
    ["dirname", "dir"].includes(node.name.text)
  ) {
    return context.directory;
  }
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === context.pathName &&
    node.expression.name.text === "join"
  ) {
    const parts = node.arguments.map((argument) =>
      stringValue(argument, context, seen)
    );
    if (parts.some((part) => part === undefined)) {
      return undefined;
    }
    return path.posix.join(
      ...parts.filter((part): part is string => part !== undefined)
    );
  }
  return undefined;
};
