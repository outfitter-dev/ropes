import ts from "typescript-parser";

import {
  literalProperty,
  location,
  parseSource,
  text,
} from "./javascript-ast.ts";
import type { DeclaredMessages, PluginRule } from "./javascript-types.ts";

const exportedValue = (source: ts.SourceFile): ts.Expression | undefined => {
  const assignment = source.statements.find(ts.isExportAssignment);
  if (assignment === undefined || assignment.isExportEquals === true) {
    return undefined;
  }
  let value: ts.Expression | undefined = assignment.expression;
  if (ts.isIdentifier(value)) {
    const name = value.text;
    const declarations = source.statements.flatMap((statement) =>
      ts.isVariableStatement(statement) &&
      statement.declarationList.getFirstToken(source)?.kind ===
        ts.SyntaxKind.ConstKeyword
        ? statement.declarationList.declarations.filter(
            (item) => ts.isIdentifier(item.name) && item.name.text === name
          )
        : []
    );
    const [declaration] = declarations;
    let local = declarations.length === 1 && declaration !== undefined;
    const visit = (node: ts.Node) => {
      if (
        ts.isIdentifier(node) &&
        node.text === name &&
        node !== declaration?.name &&
        node !== assignment.expression
      ) {
        local = false;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (
      !local ||
      declaration === undefined ||
      declaration.end >= assignment.getStart(source)
    ) {
      return undefined;
    }
    value = declaration.initializer;
  }
  return value;
};

const metadataIsLocal = (source: ts.SourceFile) => {
  let unsafe = false;
  const inspect = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      unsafe = true;
    }
    if (ts.isIdentifier(node) && node.text === "Object") {
      const { parent } = node;
      if (
        !(
          ts.isPropertyAccessExpression(parent) &&
          parent.expression === node &&
          parent.name.text === "freeze" &&
          ts.isCallExpression(parent.parent) &&
          parent.parent.expression === parent
        )
      ) {
        unsafe = true;
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(source);
  return !unsafe;
};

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
  if (
    !metadataIsLocal(source) ||
    value === undefined ||
    !ts.isObjectLiteralExpression(value)
  ) {
    return unknown;
  }
  const meta = metadataObject(literalProperty(value, "meta"));
  if (meta === undefined) {
    return unknown;
  }
  const messages = literalProperty(meta, "messages");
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
    const id = ts.isIdentifier(item.name) ? item.name.text : text(item.name);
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
