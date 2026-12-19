import type {
  ArrayExpressionNode,
  AstNode,
  CallExpressionNode,
  ClassLikeNode,
  FunctionLikeNode,
  IdentifierNode,
  LiteralNode,
  MemberExpressionNode,
  ObjectExpressionNode,
  PropertyNode,
  SpreadElementNode,
  TemplateLiteralNode,
} from "./types.ts";

export const isIdentifier = (
  node: AstNode | null | undefined
): node is IdentifierNode => node?.type === "Identifier";

export const isLiteral = (
  node: AstNode | null | undefined
): node is LiteralNode => node?.type === "Literal";

export const isTemplateLiteral = (
  node: AstNode | null | undefined
): node is TemplateLiteralNode => node?.type === "TemplateLiteral";

export const isCallExpression = (
  node: AstNode | null | undefined
): node is CallExpressionNode => node?.type === "CallExpression";

export const isNewExpression = (
  node: AstNode | null | undefined
): node is CallExpressionNode => node?.type === "NewExpression";

export const isMemberExpression = (
  node: AstNode | null | undefined
): node is MemberExpressionNode => node?.type === "MemberExpression";

export const isArrayExpression = (
  node: AstNode | null | undefined
): node is ArrayExpressionNode => node?.type === "ArrayExpression";

export const isObjectExpression = (
  node: AstNode | null | undefined
): node is ObjectExpressionNode => node?.type === "ObjectExpression";

export const isProperty = (
  node: AstNode | null | undefined
): node is PropertyNode => node?.type === "Property";

export const isSpreadElement = (
  node: AstNode | null | undefined
): node is SpreadElementNode => node?.type === "SpreadElement";

export const isFunctionLike = (
  node: AstNode | null | undefined
): node is FunctionLikeNode =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression" ||
  node?.type === "FunctionDeclaration";

export const isClassLike = (
  node: AstNode | null | undefined
): node is ClassLikeNode =>
  node?.type === "ClassDeclaration" || node?.type === "ClassExpression";

const hasExpression = (
  node: AstNode
): node is AstNode & { readonly expression?: AstNode } => "expression" in node;

const hasArgument = (
  node: AstNode
): node is AstNode & { readonly argument?: AstNode } => "argument" in node;

/** Strips wrapper expressions (`await`, `as`, `satisfies`, non-null, parens). */
export const unwrapExpr = (
  node: AstNode | null | undefined
): AstNode | undefined => {
  let current = node ?? undefined;
  while (current !== undefined) {
    if (
      current.type === "AwaitExpression" &&
      hasArgument(current) &&
      current.argument !== undefined
    ) {
      current = current.argument;
      continue;
    }
    if (
      (current.type === "TSAsExpression" ||
        current.type === "TSSatisfiesExpression" ||
        current.type === "TSTypeAssertion" ||
        current.type === "TSNonNullExpression" ||
        current.type === "ChainExpression" ||
        current.type === "ParenthesizedExpression") &&
      hasExpression(current) &&
      current.expression !== undefined
    ) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
};

/** Returns the static string value of a Literal or static TemplateLiteral. */
export const staticString = (
  node: AstNode | null | undefined
): string | undefined => {
  const expr = unwrapExpr(node);
  if (isLiteral(expr) && typeof expr.value === "string") {
    return expr.value;
  }
  if (
    isTemplateLiteral(expr) &&
    expr.expressions.length === 0 &&
    expr.quasis.length === 1
  ) {
    return expr.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
};

/** Returns the terminal identifier name of a call callee (`spawn` or `Bun.spawn`). */
export const calleeName = (node: CallExpressionNode): string | undefined => {
  const callee = unwrapExpr(node.callee);
  if (isIdentifier(callee)) {
    return callee.name;
  }
  if (isMemberExpression(callee) && callee.computed !== true) {
    return isIdentifier(callee.property) ? callee.property.name : undefined;
  }
  return undefined;
};

/** Returns the static property name of an object Property key. */
export const propertyName = (prop: PropertyNode): string | undefined => {
  if (prop.computed !== true && isIdentifier(prop.key)) {
    return prop.key.name;
  }
  return staticString(prop.key);
};
