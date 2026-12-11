import path from "node:path";

import ts from "typescript-parser";

import { importedRoot, importedTestValue } from "./moving-fixture-imports.ts";
import { testFile } from "./moving-fixture-program.ts";

export interface MovingFixtureProducer {
  readonly identifier: string;
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

const constDeclaration = (node: ts.Node): boolean =>
  ts.isVariableDeclaration(node) &&
  ts.isVariableDeclarationList(node.parent) &&
  // oxlint-disable-next-line no-bitwise -- TypeScript NodeFlags are a bitmask; preserve combined flags.
  (node.parent.flags & ts.NodeFlags.Const) !== 0;

const producer = (node: ts.Node): MovingFixtureProducer | undefined => {
  if (
    !(ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) ||
    !node.initializer ||
    ts.isArrowFunction(node.initializer) ||
    ts.isFunctionExpression(node.initializer)
  ) {
    return undefined;
  }
  let owner: ts.Node | undefined = node;
  const names: string[] = [];
  while (owner !== undefined && !ts.isSourceFile(owner)) {
    if (
      (ts.isVariableDeclaration(owner) || ts.isPropertyAssignment(owner)) &&
      ts.isIdentifier(owner.name)
    ) {
      names.unshift(owner.name.text);
    }
    if (constDeclaration(owner)) {
      const source = node.getSourceFile();
      const point = source.getLineAndCharacterOfPosition(node.getStart(source));
      return {
        column: point.character + 1,
        identifier: names.join("."),
        line: point.line + 1,
        path: path.posix.relative("/rigging", source.fileName),
      };
    }
    owner = owner.parent;
  }
  return undefined;
};

const referenceSymbol = (node: ts.Node, checker: ts.TypeChecker) => {
  let at = node;
  if (ts.isPropertyAccessExpression(node)) {
    at = node.name;
  } else if (ts.isElementAccessExpression(node)) {
    at = node.argumentExpression;
  }
  const symbol = checker.getSymbolAtLocation(at);
  // oxlint-disable-next-line no-bitwise -- TypeScript SymbolFlags are a bitmask; preserve combined flags.
  return symbol && (symbol.flags & ts.SymbolFlags.Alias) !== 0
    ? checker.getAliasedSymbol(symbol)
    : symbol;
};

const callableValue = (
  node: ts.Node,
  checker: ts.TypeChecker,
  seen = new Set<ts.Node>()
): boolean => {
  if (seen.has(node) || seen.size >= 256) {
    return true;
  }
  seen.add(node);
  if (ts.isFunctionLike(node)) {
    return true;
  }
  if (
    (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) &&
    node.initializer
  ) {
    return callableValue(node.initializer, checker, seen);
  }
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    return (referenceSymbol(node, checker)?.declarations ?? []).some((item) =>
      callableValue(item, checker, seen)
    );
  }
  return false;
};

const referenceProducers = (
  node: ts.Node,
  checker: ts.TypeChecker,
  seen: Set<ts.Symbol>,
  follow: (expression: ts.Expression) => readonly MovingFixtureProducer[]
): MovingFixtureProducer[] => {
  if (importedTestValue(node, checker)) {
    return [];
  }
  const symbol = referenceSymbol(node, checker);
  if (!symbol || seen.has(symbol)) {
    return [];
  }
  seen.add(symbol);
  const declarations = symbol.declarations ?? [];
  const results: MovingFixtureProducer[] = [];
  for (const declaration of declarations) {
    const source = declaration.getSourceFile();
    if (!testFile(source.fileName)) {
      // Values must come from another source file; functions are not constants.
      if (source !== node.getSourceFile() && importedRoot(node, checker)) {
        const value = callableValue(declaration, checker)
          ? undefined
          : producer(declaration);
        if (value) {
          results.push(value);
        }
      }
    } else if (
      source === node.getSourceFile() &&
      ts.isVariableDeclaration(declaration) &&
      constDeclaration(declaration) &&
      declaration.initializer
    ) {
      results.push(...follow(declaration.initializer));
    }
  }
  return results;
};

/** Follow resolved symbols, including aliases, without evaluating target code. */
export const producersIn = (
  node: ts.Node,
  checker: ts.TypeChecker,
  seen = new Set<ts.Symbol>()
): MovingFixtureProducer[] => {
  // Bound alias traversal as well as cycles; deeper dependencies remain unknown.
  if (seen.size >= 256 || ts.isTypeNode(node)) {
    return [];
  }
  if (
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    return producersIn(node.expression, checker, seen);
  }
  if (
    ts.isElementAccessExpression(node) &&
    !ts.isStringLiteral(node.argumentExpression) &&
    !ts.isNumericLiteral(node.argumentExpression)
  ) {
    return [];
  }
  if (
    ts.isIdentifier(node) ||
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    return referenceProducers(node, checker, seen, (initializer) =>
      producersIn(initializer, checker, seen)
    );
  }
  // A function result is not its imported arguments or its implementation.
  if (
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isFunctionLike(node)
  ) {
    return [];
  }
  const results: MovingFixtureProducer[] = [];
  ts.forEachChild(node, (child) => {
    results.push(...producersIn(child, checker, seen));
  });
  return results;
};
