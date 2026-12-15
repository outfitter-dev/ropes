import ts from "typescript-parser";

export type ReadKind = "bun-file" | "read-file" | "read-file-sync";
export type ConsumerMatcher =
  | "includes"
  | "match-all"
  | "regex-test"
  | "to-be"
  | "to-contain"
  | "to-end-with"
  | "to-equal"
  | "to-match"
  | "to-match-inline-snapshot"
  | "to-match-object"
  | "to-match-snapshot";

export interface Scope {
  readonly end: number;
  readonly start: number;
}

export const readKind = (call: ts.CallExpression): ReadKind | undefined => {
  if (ts.isIdentifier(call.expression)) {
    if (call.expression.text === "readFile") {
      return "read-file";
    }
    if (call.expression.text === "readFileSync") {
      return "read-file-sync";
    }
  }
  return ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    call.expression.expression.text === "Bun" &&
    call.expression.name.text === "file"
    ? "bun-file"
    : undefined;
};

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
    if (ts.isCallExpression(node) && readKind(node) !== undefined) {
      const point = source.getLineAndCharacterOfPosition(node.getStart(source));
      if (point.line + 1 === line && point.character + 1 === column) {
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
      (ts.isArrowFunction(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isMethodDeclaration(node)) &&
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

const expectMatchers = new Map<string, ConsumerMatcher>([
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

export const matcherKind = (
  call: ts.CallExpression
): ConsumerMatcher | undefined => {
  if (!ts.isPropertyAccessExpression(call.expression)) {
    return undefined;
  }
  const name = call.expression.name.text;
  const expect = expectMatchers.get(name);
  if (expect !== undefined && rootedInExpectCall(call.expression.expression)) {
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
