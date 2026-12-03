import ts from "typescript-parser";

import { callName } from "./javascript-ast.ts";
import { stringValue } from "./javascript-values.ts";
import type { StaticContext } from "./javascript-values.ts";

const access = (node: ts.Expression | undefined): string | undefined => {
  if (node === undefined) {
    return undefined;
  }
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  if (ts.isPropertyAccessExpression(node)) {
    const parent = access(node.expression);
    return parent === undefined ? undefined : `${parent}.${node.name.text}`;
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isNumericLiteral(node.argumentExpression)
  ) {
    const parent = access(node.expression);
    return parent === undefined
      ? undefined
      : `${parent}[${node.argumentExpression.text}]`;
  }
  return undefined;
};

const rejects = (node: ts.Statement) => {
  if (!ts.isBlock(node) || node.statements.length !== 1) {
    return false;
  }
  const [first] = node.statements;
  return first !== undefined && ts.isThrowStatement(first);
};

const unequal = (
  node: ts.Expression,
  key: string,
  value: number | string,
  context?: StaticContext
): boolean => {
  if (
    !ts.isBinaryExpression(node) ||
    node.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    access(node.left) !== key
  ) {
    return false;
  }
  if (typeof value === "number") {
    return ts.isNumericLiteral(node.right) && Number(node.right.text) === value;
  }
  return context !== undefined && stringValue(node.right, context) === value;
};

const disjunctions = (node: ts.Expression): ts.Expression[] =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind === ts.SyntaxKind.BarBarToken
    ? [...disjunctions(node.left), ...disjunctions(node.right)]
    : [node];

const spawnBinding = (
  statement: ts.Statement,
  spawn: string,
  parameters: string[]
): string | undefined => {
  if (!ts.isVariableStatement(statement)) {
    return undefined;
  }
  const [declaration] = statement.declarationList.declarations;
  const call = declaration?.initializer;
  if (
    declaration === undefined ||
    !ts.isIdentifier(declaration.name) ||
    call === undefined ||
    !callName(call, spawn)
  ) {
    return undefined;
  }
  const [command, args, options] = call.arguments;
  if (access(command) !== parameters[0] || access(args) !== parameters[1]) {
    return undefined;
  }
  if (options === undefined || !ts.isObjectLiteralExpression(options)) {
    return undefined;
  }
  const hasCwd = options.properties.some(
    (item) =>
      ts.isShorthandPropertyAssignment(item) && item.name.text === parameters[2]
  );
  return hasCwd ? declaration.name.text : undefined;
};

/** The passing declaration must call a wrapper that rejects nonzero status. */
export const checkedRunner = (
  source: ts.SourceFile,
  spawn: string
): string | undefined => {
  for (const fn of source.statements) {
    if (
      !ts.isFunctionDeclaration(fn) ||
      fn.name === undefined ||
      fn.body === undefined ||
      fn.parameters.length !== 3
    ) {
      continue;
    }
    const parameters = fn.parameters.flatMap((parameter) =>
      ts.isIdentifier(parameter.name) ? [parameter.name.text] : []
    );
    if (parameters.length !== 3) {
      continue;
    }
    for (const statement of fn.body.statements) {
      const result = spawnBinding(statement, spawn, parameters);
      if (result === undefined) {
        continue;
      }
      if (
        fn.body.statements.some(
          (item) =>
            ts.isIfStatement(item) &&
            unequal(item.expression, `${result}.status`, 0) &&
            rejects(item.thenStatement)
        )
      ) {
        return fn.name.text;
      }
    }
  }
  return undefined;
};

const parsedBinding = (
  statement: ts.Statement,
  result: string
): string | undefined => {
  if (!ts.isVariableStatement(statement)) {
    return undefined;
  }
  const [parsed] = statement.declarationList.declarations;
  const initializer = parsed?.initializer;
  if (
    parsed === undefined ||
    !ts.isIdentifier(parsed.name) ||
    initializer === undefined ||
    !ts.isCallExpression(initializer)
  ) {
    return undefined;
  }
  const [input] = initializer.arguments;
  return access(initializer.expression) === "JSON.parse" &&
    initializer.arguments.length === 1 &&
    access(input) === `${result}.stdout`
    ? parsed.name.text
    : undefined;
};

/** Tie the rejection guard to this spawn result and its parsed diagnostic array. */
export const checkedNegative = (
  statement: ts.Statement,
  statements: readonly ts.Statement[],
  context: StaticContext,
  id: string
): boolean => {
  if (!ts.isVariableStatement(statement)) {
    return false;
  }
  const [declaration] = statement.declarationList.declarations;
  if (declaration === undefined || !ts.isIdentifier(declaration.name)) {
    return false;
  }
  const result = declaration.name.text;
  const following = statements.slice(statements.indexOf(statement) + 1);
  for (const candidate of following) {
    const report = parsedBinding(candidate, result);
    if (report === undefined) {
      continue;
    }
    const code = `${id.replace("/", "(")})`;
    if (
      following.some((guard) => {
        if (!ts.isIfStatement(guard) || !rejects(guard.thenStatement)) {
          return false;
        }
        const clauses = disjunctions(guard.expression);
        return (
          clauses.length === 3 &&
          clauses.some((clause) => unequal(clause, `${result}.status`, 1)) &&
          clauses.some((clause) =>
            unequal(clause, `${report}.diagnostics.length`, 1)
          ) &&
          clauses.some((clause) =>
            unequal(clause, `${report}.diagnostics[0].code`, code, context)
          )
        );
      })
    ) {
      return true;
    }
  }
  return false;
};
