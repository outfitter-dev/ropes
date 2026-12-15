import { isLiteral } from "./ast-helpers.ts";
import type { CallSite } from "./process-callbacks.ts";
import { isNode, valueAt } from "./process-callbacks.ts";
import type { AstNode } from "./types.ts";

const shortCircuits = (operator: unknown, value: unknown): boolean => {
  const truthy = Boolean(value);
  if (operator === "&&") {
    return !truthy;
  }
  if (operator === "||") {
    return truthy;
  }
  return value !== undefined && value !== null;
};

type Selector = AstNode &
  (
    | {
        type: "ConditionalExpression";
        test: AstNode;
        consequent: AstNode;
        alternate: AstNode;
      }
    | {
        type: "LogicalExpression";
        operator: string;
        left: AstNode;
        right: AstNode;
      }
  );
type Value = AstNode | null | undefined;

const isSelector = (value: Value): value is Selector =>
  value?.type === "ConditionalExpression" ||
  value?.type === "LogicalExpression";

// Reduce only literal decisions. An entry with no result also breaks a cycle
// through an alias. Cache completed branches for repeated inputs like a && a.
export const selectedValue = (
  site: CallSite,
  input: AstNode | undefined
): Value => {
  let value = valueAt(site, input);
  const results = new Map<Selector, Value>();
  const stack: { selector: Selector; selected: boolean }[] = [];
  while (true) {
    if (isSelector(value)) {
      if (!results.has(value)) {
        results.set(value, undefined);
        stack.push({ selected: false, selector: value });
        value = valueAt(
          site,
          value.type === "ConditionalExpression" ? value.test : value.left
        );
        continue;
      }
      value = results.get(value);
    }
    const frame = stack.pop();
    if (!frame) {
      return value;
    }
    const { selector } = frame;
    if (frame.selected) {
      results.set(selector, value);
      continue;
    }
    if (value !== null && !isLiteral(value)) {
      return undefined;
    }
    stack.push({ selected: true, selector });
    if (selector.type === "ConditionalExpression") {
      const truthy = Boolean(value?.value);
      value = valueAt(site, truthy ? selector.consequent : selector.alternate);
    } else if (!shortCircuits(selector.operator, value?.value)) {
      value = valueAt(site, selector.right);
    }
  }
};

export const knownCondition = (
  site: CallSite,
  node: AstNode
): boolean | undefined => {
  const value = selectedValue(site, node);
  return value === null || isLiteral(value) ? Boolean(value?.value) : undefined;
};

export const conditionalChildren = (
  site: CallSite,
  node: AstNode
): AstNode[] | undefined => {
  if (
    (node.type === "IfStatement" || node.type === "ConditionalExpression") &&
    "test" in node &&
    isNode(node.test) &&
    "consequent" in node &&
    "alternate" in node
  ) {
    const truthy = knownCondition(site, node.test);
    if (truthy !== undefined) {
      const branch = truthy ? node.consequent : node.alternate;
      return isNode(branch) ? [node.test, branch] : [node.test];
    }
  }
  if (
    node.type === "LogicalExpression" &&
    "left" in node &&
    isNode(node.left) &&
    "operator" in node
  ) {
    const left = selectedValue(site, node.left);
    if (
      (left === null || isLiteral(left)) &&
      "right" in node &&
      isNode(node.right)
    ) {
      return shortCircuits(node.operator, left?.value)
        ? [node.left]
        : [node.left, node.right];
    }
  }
  return undefined;
};
