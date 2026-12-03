import ts from "typescript-parser";

import { relativeFile, text } from "./javascript-ast.ts";
import type { PluginRule } from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

const localUses = (
  source: ts.SourceFile,
  name: string,
  allowed: (node: ts.Identifier) => boolean
) => {
  let local = true;
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name && !allowed(node)) {
      local = false;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return local;
};

const testerIsLocal = (source: ts.SourceFile, name: string) =>
  localUses(source, name, (node) => {
    const { parent } = node;
    return (
      (ts.isVariableDeclaration(parent) && parent.name === node) ||
      (ts.isPropertyAccessExpression(parent) &&
        parent.expression === node &&
        parent.name.text === "run" &&
        ts.isCallExpression(parent.parent) &&
        parent.parent.expression === parent)
    );
  });

const runtimeConstructor = (source: ts.SourceFile) => {
  let constructor: string | undefined;
  for (const statement of source.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      text(statement.moduleSpecifier) !== "oxlint/plugins-dev"
    ) {
      continue;
    }
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (
      clause?.phaseModifier !== undefined ||
      bindings === undefined ||
      !ts.isNamedImports(bindings)
    ) {
      continue;
    }
    constructor = bindings.elements.find(
      (item) =>
        !item.isTypeOnly &&
        (item.propertyName ?? item.name).text === "RuleTester"
    )?.name.text;
    if (constructor !== undefined) {
      break;
    }
  }
  let binding: string | undefined;
  if (
    constructor !== undefined &&
    localUses(
      source,
      constructor,
      (node) =>
        (ts.isImportSpecifier(node.parent) && node.parent.name === node) ||
        (ts.isNewExpression(node.parent) && node.parent.expression === node)
    )
  ) {
    binding = constructor;
  }
  return binding;
};

export const runtimeRule = (
  source: ts.SourceFile,
  file: SourceFile,
  rule: PluginRule,
  testers: Map<string, number>
) => {
  const declaration = source.statements.find(
    (statement): statement is ts.ImportDeclaration =>
      ts.isImportDeclaration(statement) &&
      relativeFile(file.path, text(statement.moduleSpecifier) ?? "") ===
        rule.file.path &&
      statement.importClause?.name !== undefined &&
      statement.importClause.phaseModifier === undefined
  );
  const binding = declaration?.importClause?.name?.text;
  let selected: string | undefined;
  if (
    binding !== undefined &&
    localUses(
      source,
      binding,
      (node) =>
        (ts.isImportClause(node.parent) && node.parent.name === node) ||
        (ts.isCallExpression(node.parent) &&
          node.parent.arguments[1] === node &&
          ts.isPropertyAccessExpression(node.parent.expression) &&
          node.parent.expression.name.text === "run" &&
          ts.isIdentifier(node.parent.expression.expression) &&
          testers.has(node.parent.expression.expression.text))
    )
  ) {
    selected = binding;
  }
  return selected;
};

export const testerBindings = (source: ts.SourceFile) => {
  const constructor = runtimeConstructor(source);
  const testers = new Map<string, number>();
  for (const statement of source.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      statement.declarationList.getFirstToken(source)?.kind !==
        ts.SyntaxKind.ConstKeyword
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const value = declaration.initializer;
      if (
        ts.isIdentifier(declaration.name) &&
        value !== undefined &&
        ts.isNewExpression(value) &&
        ts.isIdentifier(value.expression) &&
        value.expression.text === constructor &&
        testerIsLocal(source, declaration.name.text)
      ) {
        testers.set(declaration.name.text, declaration.end);
      }
    }
  }
  return testers;
};
