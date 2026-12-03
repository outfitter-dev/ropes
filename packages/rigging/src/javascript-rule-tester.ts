import ts from "typescript-parser";

import { location, parseSource, property, text } from "./javascript-ast.ts";
import { expectedMessages } from "./javascript-expected-messages.ts";
import { declaredMessages } from "./javascript-message-keys.ts";
import {
  runtimeRule,
  testerBindings,
} from "./javascript-rule-tester-bindings.ts";
import type {
  PluginRule,
  RuleTesterCases,
  RuleTesterEvidence,
} from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

const literalObject = (
  node: ts.Expression | undefined
): ts.ObjectLiteralExpression | undefined => {
  let object: ts.ObjectLiteralExpression | undefined;
  if (node !== undefined && ts.isObjectLiteralExpression(node)) {
    const names = node.properties.map((item) => {
      let name: string | undefined;
      if (
        ts.isPropertyAssignment(item) &&
        !ts.isComputedPropertyName(item.name)
      ) {
        name = ts.isIdentifier(item.name) ? item.name.text : text(item.name);
      }
      return name;
    });
    if (!names.includes(undefined) && new Set(names).size === names.length) {
      object = node;
    }
  }
  return object;
};

const invalidErrors = (value: ts.Expression | undefined) => {
  if (value === undefined) {
    return false;
  }
  if (ts.isNumericLiteral(value)) {
    return Number.isSafeInteger(Number(value.text)) && Number(value.text) > 0;
  }
  return (
    ts.isArrayLiteralExpression(value) &&
    value.elements.length > 0 &&
    value.elements.every((item) => {
      const object = literalObject(item);
      return (
        object !== undefined &&
        ((text(property(object, "message"))?.trim() ?? "") !== "" ||
          (text(property(object, "messageId"))?.trim() ?? "") !== "")
      );
    })
  );
};

const cases = (
  file: SourceFile,
  options: ts.ObjectLiteralExpression,
  key: "valid" | "invalid"
): RuleTesterCases => {
  if (
    options.properties.some(
      (item) =>
        ts.isSpreadAssignment(item) || ts.isComputedPropertyName(item.name)
    )
  ) {
    return { cases: [], status: "unknown" };
  }
  const declarations = options.properties.filter(
    (item) =>
      !ts.isSpreadAssignment(item) &&
      (ts.isIdentifier(item.name) ? item.name.text : text(item.name)) === key
  );
  if (declarations.length === 0) {
    return { cases: [], status: "missing" };
  }
  const [declaration] = declarations;
  if (
    declarations.length !== 1 ||
    declaration === undefined ||
    !ts.isPropertyAssignment(declaration)
  ) {
    return { cases: [], status: "unknown" };
  }
  const value = declaration.initializer;
  if (!ts.isArrayLiteralExpression(value)) {
    return { cases: [], status: "unknown" };
  }
  const supported = value.elements.every((item) => {
    if (key === "valid" && text(item) !== undefined) {
      return true;
    }
    const object = literalObject(item);
    return (
      object !== undefined &&
      text(property(object, "code")) !== undefined &&
      (key === "valid" || invalidErrors(property(object, "errors")))
    );
  });
  if (!supported) {
    return { cases: [], status: "unknown" };
  }
  return {
    cases: value.elements.map((item) => location(file, item)),
    status: value.elements.length === 0 ? "missing" : "present",
  };
};

/** Trace only direct top-level calls on an imported Oxlint RuleTester. */
export const ruleTesterEvidence = (
  files: SourceFile[],
  rule: PluginRule
): RuleTesterEvidence[] =>
  files.flatMap((file) => {
    if (!/\.[cm]?[jt]sx?$/u.test(file.path)) {
      return [];
    }
    const source = parseSource(file);
    const testers = testerBindings(source);
    const binding = runtimeRule(source, file, rule, testers);
    if (binding === undefined) {
      return [];
    }
    const result: RuleTesterEvidence[] = [];
    for (const statement of source.statements) {
      if (
        !ts.isExpressionStatement(statement) ||
        !ts.isCallExpression(statement.expression)
      ) {
        continue;
      }
      const call = statement.expression;
      if (
        !ts.isPropertyAccessExpression(call.expression) ||
        !ts.isIdentifier(call.expression.expression) ||
        (testers.get(call.expression.expression.text) ?? Infinity) >=
          call.getStart(source) ||
        call.expression.name.text !== "run"
      ) {
        continue;
      }
      const [name, selectedRule, options] = call.arguments;
      const object =
        options !== undefined && ts.isObjectLiteralExpression(options)
          ? options
          : undefined;
      if (
        call.arguments.length !== 3 ||
        text(name) === undefined ||
        selectedRule === undefined ||
        !ts.isIdentifier(selectedRule) ||
        selectedRule.text !== binding ||
        object === undefined
      ) {
        continue;
      }
      const invalid = cases(file, object, "invalid");
      result.push({
        invalid,
        location: location(file, call),
        messageIds:
          invalid.status === "present"
            ? expectedMessages(file, object, declaredMessages(rule))
            : [],
        valid: cases(file, object, "valid"),
      });
    }
    return result;
  });
