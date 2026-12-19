import ts from "typescript-parser";

import { functionLike, readKind } from "./audit-read-bindings.ts";

export { readKind } from "./audit-read-bindings.ts";
export type { ReadKind } from "./audit-read-bindings.ts";
export type ExpectMatcher =
  | "to-be"
  | "to-contain"
  | "to-end-with"
  | "to-equal"
  | "to-match"
  | "to-match-inline-snapshot"
  | "to-match-object"
  | "to-match-snapshot";
export type ConsumerMatcher =
  | ExpectMatcher
  | "includes"
  | "match-all"
  | "regex-test";

export interface Scope {
  readonly end: number;
  readonly start: number;
}

export const callAt = (
  source: ts.SourceFile,
  line: number,
  column: number
): ts.CallExpression | undefined => {
  let found: ts.CallExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (found !== undefined) {
      return;
    }
    if (ts.isCallExpression(node)) {
      const positions = [node.getStart(source)];
      if (ts.isPropertyAccessExpression(node.expression)) {
        positions.push(node.expression.name.getStart(source));
      }
      const matches = positions.some((position) => {
        const point = source.getLineAndCharacterOfPosition(position);
        return point.line + 1 === line && point.character + 1 === column;
      });
      if (matches && readKind(source, node) !== undefined) {
        found = node;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const containsTestApi = (node: ts.Node): boolean => {
  if (ts.isIdentifier(node)) {
    return node.text === "test" || node.text === "it";
  }
  if (
    ts.isCallExpression(node) ||
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
  ) {
    return containsTestApi(node.expression);
  }
  return false;
};

const collectScopes = (
  source: ts.SourceFile,
  onlyTests: boolean
): readonly Scope[] => {
  const scopes: Scope[] = [];
  const visit = (node: ts.Node): void => {
    if (
      functionLike(node) &&
      (!onlyTests ||
        (ts.isCallExpression(node.parent) &&
          containsTestApi(node.parent.expression)))
    ) {
      scopes.push({ end: node.end, start: node.getStart(source) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return scopes;
};

export const functionScopes = (source: ts.SourceFile): readonly Scope[] =>
  collectScopes(source, false);

export const testScopes = (source: ts.SourceFile): readonly Scope[] =>
  collectScopes(source, true);

export const smallestScope = (
  scopes: readonly Scope[],
  position: number
): Scope | undefined =>
  scopes
    .filter(({ end, start }) => start <= position && position < end)
    .toSorted((a, b) => a.end - a.start - (b.end - b.start))[0];

export const sameScope = (a: Scope, b: Scope): boolean =>
  a.start === b.start && a.end === b.end;

const rootedInExpectCall = (node: ts.Expression): boolean => {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "expect"
  ) {
    return true;
  }
  return ts.isPropertyAccessExpression(node)
    ? rootedInExpectCall(node.expression)
    : false;
};

const expectMatchers = new Map<string, ExpectMatcher>([
  ["toBe", "to-be"],
  ["toContain", "to-contain"],
  ["toEndWith", "to-end-with"],
  ["toEqual", "to-equal"],
  ["toMatch", "to-match"],
  ["toMatchInlineSnapshot", "to-match-inline-snapshot"],
  ["toMatchObject", "to-match-object"],
  ["toMatchSnapshot", "to-match-snapshot"],
]);
const memberMatchers = new Map<string, ConsumerMatcher>([
  ["includes", "includes"],
  ["matchAll", "match-all"],
]);
const inferredMatchers = new Set<ConsumerMatcher>([
  "includes",
  "match-all",
  "regex-test",
  "to-contain",
  "to-match",
  "to-match-inline-snapshot",
  "to-match-snapshot",
]);

const regexReceiver = (node: ts.Expression): boolean => {
  if (ts.isParenthesizedExpression(node)) {
    return regexReceiver(node.expression);
  }
  return (
    ts.isRegularExpressionLiteral(node) ||
    (ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "RegExp")
  );
};

/** Direct expect matchers are a narrower set than general text consumers. */
export const expectMatcherKind = (
  call: ts.CallExpression
): ExpectMatcher | "other-expect" | undefined => {
  if (
    !ts.isPropertyAccessExpression(call.expression) ||
    !rootedInExpectCall(call.expression.expression)
  ) {
    return undefined;
  }
  return expectMatchers.get(call.expression.name.text) ?? "other-expect";
};

export const matcherKind = (
  call: ts.CallExpression
): ConsumerMatcher | undefined => {
  if (!ts.isPropertyAccessExpression(call.expression)) {
    return undefined;
  }
  const name = call.expression.name.text;
  const expect = expectMatcherKind(call);
  if (expect !== undefined && expect !== "other-expect") {
    return expect;
  }
  if (name === "test") {
    return regexReceiver(call.expression.expression) ? "regex-test" : undefined;
  }
  return memberMatchers.get(name);
};

export const consumerCalls = (
  source: ts.SourceFile
): readonly {
  readonly call: ts.CallExpression;
  readonly inferred: boolean;
  readonly matcher: ConsumerMatcher;
}[] => {
  const found: {
    call: ts.CallExpression;
    inferred: boolean;
    matcher: ConsumerMatcher;
  }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const matcher = matcherKind(node);
      if (matcher !== undefined) {
        found.push({
          call: node,
          inferred: inferredMatchers.has(matcher),
          matcher,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};
