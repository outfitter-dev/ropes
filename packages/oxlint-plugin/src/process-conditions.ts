import { isIdentifier, isLiteral, unwrapExpr } from "./ast-helpers.ts";
import { bindingOf } from "./bindings.ts";
import type { AstNode, Binding, RuleContext } from "./types.ts";

export interface CallSite {
  readonly source: RuleContext["sourceCode"];
  // A missing entry means unknown. Null means definitely omitted.
  readonly parameters: ReadonlyMap<Binding, AstNode | null>;
}

export const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

// Only follow a stable local value. Overload signatures share one binding
// with their implementation but have no executable body of their own.
const valueAt = (
  site: CallSite,
  input: AstNode | undefined
): AstNode | null | undefined => {
  let node = unwrapExpr(input);
  const seen = new Set<Binding>();
  while (isIdentifier(node)) {
    const binding = bindingOf(site.source, node);
    if (!binding || binding.defs.length === 0) {
      return node;
    }
    if (
      seen.has(binding) ||
      binding.references.some((r) => r.isWrite() && r.init !== true)
    ) {
      return undefined;
    }
    seen.add(binding);
    const definitions = binding.defs.filter(
      (d) => d.type !== "FunctionName" || d.node.type !== "TSDeclareFunction"
    );
    const [definition] = definitions;
    if (definitions.length !== 1) {
      return undefined;
    }
    if (definition?.type === "Parameter") {
      return site.parameters.get(binding);
    }
    if (definition?.type === "ImportBinding") {
      return node;
    }
    if (
      definition?.type === "FunctionName" ||
      definition?.type === "ClassName"
    ) {
      return definition.node;
    }
    if (definition?.type !== "Variable") {
      return undefined;
    }
    if (!isIdentifier(definition.node.id)) {
      return node;
    }
    node = unwrapExpr(definition.node.init);
  }
  return node;
};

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
