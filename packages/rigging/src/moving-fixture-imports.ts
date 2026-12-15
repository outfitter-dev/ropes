import ts from "typescript-parser";

import { testFile } from "./moving-fixture-program.ts";

const testModule = (
  module: ts.Symbol | undefined,
  checker: ts.TypeChecker,
  seen = new Set<ts.Symbol>()
): boolean => {
  if (!module || seen.has(module)) {
    return false;
  }
  if (seen.size >= 256) {
    return true;
  }
  seen.add(module);
  return (module.declarations ?? []).some((declaration) => {
    const source = declaration.getSourceFile();
    if (testFile(source.fileName)) {
      return true;
    }
    // Conservatively reject a barrel that re-exports test/fixture modules.
    return source.statements.some(
      (statement) =>
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier !== undefined &&
        testModule(
          checker.getSymbolAtLocation(statement.moduleSpecifier),
          checker,
          seen
        )
    );
  });
};

export const importedTestValue = (
  node: ts.Node,
  checker: ts.TypeChecker
): boolean => {
  let root = node;
  while (
    ts.isPropertyAccessExpression(root) ||
    ts.isElementAccessExpression(root)
  ) {
    root = root.expression;
  }
  const symbol = checker.getSymbolAtLocation(root);
  return (symbol?.declarations ?? []).some((declaration) => {
    let owner: ts.Node | undefined = declaration;
    while (owner !== undefined && !ts.isSourceFile(owner)) {
      if (ts.isImportDeclaration(owner)) {
        const module = checker.getSymbolAtLocation(owner.moduleSpecifier);
        return testModule(module, checker);
      }
      owner = owner.parent;
    }
    return false;
  });
};

export const importedRoot = (
  node: ts.Node,
  checker: ts.TypeChecker,
  seen = new Set<ts.Symbol>()
): boolean => {
  let root = node;
  while (
    ts.isPropertyAccessExpression(root) ||
    ts.isElementAccessExpression(root)
  ) {
    root = root.expression;
  }
  const symbol = checker.getSymbolAtLocation(root);
  if (!symbol || seen.has(symbol) || seen.size >= 256) {
    return false;
  }
  seen.add(symbol);
  return (symbol.declarations ?? []).some((declaration) => {
    if (
      ts.isImportSpecifier(declaration) &&
      ts.isTypeOnlyImportDeclaration(declaration)
    ) {
      return false;
    }
    if (
      ts.isImportSpecifier(declaration) ||
      ts.isNamespaceImport(declaration) ||
      ts.isImportClause(declaration)
    ) {
      let owner: ts.Node | undefined = declaration;
      while (owner !== undefined && !ts.isSourceFile(owner)) {
        if (ts.isImportClause(owner)) {
          return !ts.isTypeOnlyImportDeclaration(owner);
        }
        owner = owner.parent;
      }
    }
    return (
      ts.isVariableDeclaration(declaration) &&
      ts.isVariableDeclarationList(declaration.parent) &&
      declaration.parent.flags === ts.NodeFlags.Const &&
      declaration.getSourceFile() === node.getSourceFile() &&
      declaration.initializer !== undefined &&
      importedRoot(declaration.initializer, checker, seen)
    );
  });
};
