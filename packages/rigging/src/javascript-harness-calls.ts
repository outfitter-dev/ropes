import path from "node:path";

import ts from "typescript-parser";

import { checkedNegative } from "./javascript-assertions.ts";
import { callName, property } from "./javascript-ast.ts";
import { stringValue } from "./javascript-values.ts";
import type { StaticContext } from "./javascript-values.ts";

export const remap = (file: string, copies: Map<string, string>): string => {
  const [prefix] = [...copies.keys()]
    .filter((key) => file === key || file.startsWith(`${key}/`))
    .toSorted((a, b) => b.length - a.length);
  return prefix === undefined
    ? file
    : `${copies.get(prefix)}${file.slice(prefix.length)}`;
};

const invocationOf = (statement: ts.Statement): ts.Expression | undefined => {
  if (ts.isExpressionStatement(statement)) {
    return statement.expression;
  }
  if (ts.isVariableStatement(statement)) {
    const [declaration] = statement.declarationList.declarations;
    return declaration?.initializer;
  }
  return undefined;
};

export interface HarnessCall {
  call: ts.CallExpression;
  directory: string;
  config: string;
  fixture: string;
  kind: "suite" | "rule";
}

const commandArguments = (
  call: ts.CallExpression,
  context: StaticContext
): { args: (string | undefined)[]; config: string } | undefined => {
  const [commandNode, array] = call.arguments;
  const command = stringValue(commandNode, context);
  if (
    command !== "bunx" ||
    array === undefined ||
    !ts.isArrayLiteralExpression(array)
  ) {
    return undefined;
  }
  const args = array.elements.map((element) => stringValue(element, context));
  const config = args.at(2);
  return args[0] === "oxlint" && args[1] === "--config" && config !== undefined
    ? { args, config }
    : undefined;
};

const fixtureOperand = (value: string | undefined): value is string =>
  value !== undefined && !value.startsWith("-") && value.trim() !== "";

/** Recognize the checked command declaration, including its exact diagnostic guard. */
export const harnessCall = (
  statement: ts.Statement,
  statements: readonly ts.Statement[],
  context: StaticContext,
  names: { runner: string | undefined; spawn: string; rule: string }
): HarnessCall | undefined => {
  const call = invocationOf(statement);
  if (call === undefined || !ts.isCallExpression(call)) {
    return undefined;
  }
  const suite = callName(call, names.runner);
  const negative = callName(call, names.spawn);
  if (!suite && !negative) {
    return undefined;
  }
  const parsed = commandArguments(call, context);
  if (parsed === undefined) {
    return undefined;
  }
  const { args, config } = parsed;
  const options = call.arguments.at(2);
  if (suite && args.length !== 4) {
    return undefined;
  }
  let cwd = options;
  if (
    negative &&
    options !== undefined &&
    ts.isObjectLiteralExpression(options)
  ) {
    cwd = property(options, "cwd");
    if (args[3] !== "--format" || args[4] !== "json" || args.length !== 6) {
      return undefined;
    }
  }
  const directory = stringValue(cwd, context);
  const fixture = args.at(-1);
  if (directory === undefined || !fixtureOperand(fixture)) {
    return undefined;
  }
  if (
    negative &&
    !checkedNegative(statement, statements, context, names.rule)
  ) {
    return undefined;
  }
  return {
    call,
    config: path.posix.join(directory, config),
    directory,
    fixture,
    kind: suite ? "suite" : "rule",
  };
};
