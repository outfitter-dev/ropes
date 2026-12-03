import ts from "typescript-parser";

import { constantsIn } from "./javascript-ast.ts";
import { stringValue } from "./javascript-values.ts";
import type { StaticContext } from "./javascript-values.ts";

const localContext = (
  statements: readonly ts.Statement[],
  context: StaticContext
): StaticContext => {
  const values = new Map(context.values);
  const strings = new Map(context.strings);
  for (const statement of statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) {
        values.delete(declaration.name.text);
        strings.delete(declaration.name.text);
      }
    }
  }
  for (const [name, value] of constantsIn(statements)) {
    values.set(name, value);
    strings.delete(name);
  }
  return { ...context, strings, values };
};

const bindings = (
  name: ts.BindingName,
  element: ts.Expression,
  context: StaticContext
): StaticContext | undefined => {
  const strings = new Map(context.strings);
  if (ts.isIdentifier(name)) {
    const value = stringValue(element, context);
    if (value === undefined) {
      return undefined;
    }
    strings.set(name.text, value);
  } else if (
    ts.isArrayBindingPattern(name) &&
    ts.isArrayLiteralExpression(element)
  ) {
    for (const [index, binding] of name.elements.entries()) {
      const value = stringValue(element.elements[index], context);
      if (
        !ts.isBindingElement(binding) ||
        !ts.isIdentifier(binding.name) ||
        value === undefined
      ) {
        return undefined;
      }
      strings.set(binding.name.text, value);
    }
  } else {
    return undefined;
  }
  return { ...context, strings };
};

export interface StatementContext {
  statement: ts.Statement;
  statements: readonly ts.Statement[];
  context: StaticContext;
}

/** Expand literal for-of tables in order, preserving block-local declarations. */
export const statementContexts = (
  source: ts.SourceFile,
  initial: StaticContext
): StatementContext[] => {
  const contexts: StatementContext[] = [];
  const visit = (
    statements: readonly ts.Statement[],
    inherited: StaticContext
  ) => {
    const context =
      statements === source.statements
        ? inherited
        : localContext(statements, inherited);
    for (const statement of statements) {
      contexts.push({ context, statement, statements });
      if (
        !ts.isForOfStatement(statement) ||
        !ts.isVariableDeclarationList(statement.initializer) ||
        !ts.isBlock(statement.statement)
      ) {
        continue;
      }
      const [declaration] = statement.initializer.declarations;
      const expression = ts.isIdentifier(statement.expression)
        ? context.values.get(statement.expression.text)
        : statement.expression;
      if (
        declaration === undefined ||
        expression === undefined ||
        !ts.isArrayLiteralExpression(expression)
      ) {
        continue;
      }
      for (const element of expression.elements) {
        const bound = bindings(declaration.name, element, context);
        if (bound !== undefined) {
          visit(statement.statement.statements, bound);
        }
      }
    }
  };
  visit(source.statements, initial);
  return contexts;
};
