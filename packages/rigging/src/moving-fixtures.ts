import path from "node:path";

import ts from "typescript-parser";

import { fixtureProgram, testFile } from "./moving-fixture-program.ts";
import { producersIn } from "./moving-fixture-values.ts";
import type { MovingFixtureProducer } from "./moving-fixture-values.ts";
import type { SourceFile } from "./types.ts";

export interface MovingFixtureEvidence {
  readonly kind: "arithmetic-fixture" | "derived-expectation";
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly expression: string;
  readonly producers: readonly MovingFixtureProducer[];
  readonly confidence: "resolved-source-reference";
  readonly limitation: string;
}

const arithmetic = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
]);
const matchers = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toMatchObject",
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toContain",
  "toHaveLength",
  "toHaveProperty",
]);

const isExpect = (
  call: ts.CallExpression,
  checker: ts.TypeChecker
): boolean => {
  if (!ts.isIdentifier(call.expression)) {
    return false;
  }
  const symbol = checker.getSymbolAtLocation(call.expression);
  if (!symbol) {
    // Jest/Vitest may expose a global.
    return call.expression.text === "expect";
  }
  return (symbol.declarations ?? []).some((declaration) => {
    if (
      !ts.isImportSpecifier(declaration) ||
      (declaration.propertyName ?? declaration.name).text !== "expect"
    ) {
      return false;
    }
    const statement = declaration.parent.parent.parent;
    return (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      ["bun:test", "vitest", "@jest/globals"].includes(
        statement.moduleSpecifier.text
      )
    );
  });
};

const expectedArguments = (
  node: ts.Node,
  checker: ts.TypeChecker
): readonly ts.Expression[] => {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression) ||
    !matchers.has(node.expression.name.text)
  ) {
    return [];
  }
  let receiver = node.expression.expression;
  while (
    ts.isPropertyAccessExpression(receiver) &&
    ["not", "resolves", "rejects"].includes(receiver.name.text)
  ) {
    receiver = receiver.expression;
  }
  if (!ts.isCallExpression(receiver) || !isExpect(receiver, checker)) {
    return [];
  }
  // The first toHaveProperty argument names the property, the second is its oracle.
  return node.expression.name.text === "toHaveProperty"
    ? node.arguments.slice(1, 2)
    : node.arguments.slice(0, 1);
};

/** Opt-in review evidence only. A source dependency does not prove a bad test. */
export const inspectMovingFixtures = (
  files: readonly SourceFile[]
): MovingFixtureEvidence[] => {
  const { checker, program, sources } = fixtureProgram(files);
  const evidence: MovingFixtureEvidence[] = [];
  for (const source of sources) {
    if (
      !testFile(source.fileName) ||
      program.getSyntacticDiagnostics(source).length > 0
    ) {
      continue;
    }
    const record = (node: ts.Node, kind: MovingFixtureEvidence["kind"]) => {
      const producers = [
        ...new Map(
          producersIn(node, checker).map((item) => [
            `${item.path}:${item.identifier}:${item.line}:${item.column}`,
            item,
          ])
        ).values(),
      ].toSorted(
        (a, b) =>
          a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column
      );
      if (producers.length === 0) {
        return;
      }
      const point = source.getLineAndCharacterOfPosition(node.getStart(source));
      evidence.push({
        column: point.character + 1,
        confidence: "resolved-source-reference",
        expression: node.getText(source),
        kind,
        limitation:
          "Static dependency only; mutation, runtime values, intent and the need for an independent oracle are unverified.",
        line: point.line + 1,
        path: path.posix.relative("/rigging", source.fileName),
        producers,
      });
    };
    const visit = (node: ts.Node) => {
      const expected = expectedArguments(node, checker);
      for (const argument of expected) {
        record(argument, "derived-expectation");
      }
      if (
        ts.isBinaryExpression(node) &&
        arithmetic.has(node.operatorToken.kind)
      ) {
        record(node, "arithmetic-fixture");
        // One site per outer arithmetic expression.
        return;
      }
      ts.forEachChild(node, (child) => {
        if (!expected.some((argument) => argument === child)) {
          visit(child);
        }
      });
    };
    visit(source);
  }
  return evidence.toSorted(
    (a, b) =>
      a.path.localeCompare(b.path) || a.line - b.line || a.column - b.column
  );
};
