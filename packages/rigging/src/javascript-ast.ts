import path from "node:path";

import ts from "typescript-parser";

import type { EvidenceLocation } from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

export const parseSource = (file: SourceFile) =>
  ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true);

export const text = (node: ts.Node | undefined): string | undefined =>
  node !== undefined &&
  (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;

export const property = (node: ts.ObjectLiteralExpression, key: string) =>
  node.properties.find(
    (item): item is ts.PropertyAssignment =>
      ts.isPropertyAssignment(item) &&
      (ts.isIdentifier(item.name) ? item.name.text : text(item.name)) === key
  )?.initializer;

/** Resolve one unambiguous literal property without evaluating object spreads. */
export const literalProperty = (
  object: ts.ObjectLiteralExpression,
  key: string
): ts.Expression | undefined => {
  if (
    object.properties.some(
      (item) =>
        ts.isSpreadAssignment(item) ||
        (item.name !== undefined && ts.isComputedPropertyName(item.name))
    )
  ) {
    return undefined;
  }
  const matches = object.properties.filter(
    (item) =>
      (item.name !== undefined && ts.isIdentifier(item.name)
        ? item.name.text
        : text(item.name)) === key
  );
  const [match] = matches;
  return matches.length === 1 &&
    match !== undefined &&
    ts.isPropertyAssignment(match)
    ? match.initializer
    : undefined;
};

export const defaultObject = (source: ts.SourceFile) => {
  const assignment = source.statements.find(ts.isExportAssignment);
  return assignment &&
    assignment.isExportEquals !== true &&
    ts.isObjectLiteralExpression(assignment.expression)
    ? assignment.expression
    : undefined;
};

export const location = (file: SourceFile, node: ts.Node): EvidenceLocation => {
  const source = node.getSourceFile();
  const point = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { column: point.character + 1, line: point.line + 1, path: file.path };
};

export const relativeFile = (
  from: string,
  value: string
): string | undefined => {
  if (!value.startsWith(".") || value.includes("\\")) {
    return undefined;
  }
  const resolved = path.posix.normalize(
    path.posix.join(path.posix.dirname(from), value)
  );
  return resolved.startsWith("../") || path.posix.isAbsolute(resolved)
    ? undefined
    : resolved;
};

export const imported = (
  source: ts.SourceFile,
  module: string,
  name: string
): string | undefined => {
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      text(statement.moduleSpecifier) !== module
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (name === "default") {
      return clause?.name?.text;
    }
    const bindings = clause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) {
      continue;
    }
    for (const item of bindings.elements) {
      if ((item.propertyName ?? item.name).text === name) {
        return item.name.text;
      }
    }
  }
  return undefined;
};

export const callName = (
  node: ts.Node,
  name: string | undefined
): node is ts.CallExpression =>
  name !== undefined &&
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === name;

export const constantsIn = (statements: readonly ts.Statement[]) => {
  const values = new Map<string, ts.Expression>();
  const duplicates = new Set<string>();
  for (const statement of statements) {
    if (
      !ts.isVariableStatement(statement) ||
      statement.declarationList.flags !== ts.NodeFlags.Const
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) {
        continue;
      }
      if (values.has(declaration.name.text)) {
        duplicates.add(declaration.name.text);
      }
      values.set(declaration.name.text, declaration.initializer);
    }
  }
  for (const name of duplicates) {
    values.delete(name);
  }
  return values;
};

export const constants = (source: ts.SourceFile) =>
  constantsIn(source.statements);
