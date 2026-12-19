import {
  isCallExpression,
  isIdentifier,
  isLiteral,
  isMemberExpression,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { bindingOf } from "./bindings.ts";
import { pathApi } from "./path-api.ts";
import type { Origins } from "./path-flow.ts";
import { union } from "./path-flow.ts";
import type {
  AstNode,
  BinaryExpressionNode,
  Binding,
  CallExpressionNode,
  MemberExpressionNode,
  TemplateLiteralNode,
} from "./types.ts";

type Read = (input: AstNode | null | undefined) => Origins;
type ConditionalNode = AstNode & {
  readonly alternate: AstNode;
  readonly consequent: AstNode;
};

const isConditional = (
  node: AstNode | null | undefined
): node is ConditionalNode =>
  node?.type === "ConditionalExpression" &&
  "consequent" in node &&
  "alternate" in node;

const literalKinds = (value: string): Origins => {
  if (value === "..") {
    return ["parent"];
  }
  if (value === "/" || value === "\\") {
    return ["separator"];
  }
  return /^\.\.[/\\]/u.test(value) ? ["parentPrefix"] : [];
};

const combined = (left: Origins, right: Origins): Origins => {
  if (left.includes("parentPrefix") || left.includes("rootPrefix")) {
    return left;
  }
  if (!right.includes("separator")) {
    return [];
  }
  return left.includes("parent") ? ["parentPrefix"] : ["rootPrefix"];
};

const template = (node: TemplateLiteralNode, read: Read): Origins => {
  const head = node.quasis[0]?.value.cooked;
  const after = node.quasis[1]?.value.cooked;
  const [first, second] = node.expressions;
  if (!first) {
    return literalKinds(head ?? "");
  }
  if (head === "..") {
    return combined(["parent"], read(first));
  }
  if (head !== "") {
    return [];
  }
  const left = read(first);
  if (after === "/" || after === "\\") {
    return combined(left, ["separator"]);
  }
  return after === "" ? combined(left, read(second)) : [];
};

const splitFirst = (node: MemberExpressionNode, read: Read): Origins => {
  const index = unwrapExpr(node.property);
  const call = unwrapExpr(node.object);
  if (
    node.computed !== true ||
    !isLiteral(index) ||
    index.value !== 0 ||
    !isCallExpression(call)
  ) {
    return [];
  }
  const method = unwrapExpr(call.callee);
  if (
    isMemberExpression(method) &&
    method.computed !== true &&
    isIdentifier(method.property) &&
    method.property.name === "split" &&
    read(call.arguments?.[0]).includes("separator") &&
    read(method.object).includes("relative")
  ) {
    return ["first"];
  }
  return [];
};

const callKinds = (
  node: CallExpressionNode,
  read: Read,
  api: string | undefined
): Origins => {
  if (api === "relative") {
    return ["relative"];
  }
  if (api === "resolve" || api === "realpath" || api === "realpathSync") {
    return ["absolute"];
  }
  const callee = unwrapExpr(node.callee);
  if (
    isMemberExpression(callee) &&
    callee.computed !== true &&
    isIdentifier(callee.property) &&
    (callee.property.name === "replace" ||
      callee.property.name === "replaceAll")
  ) {
    return read(callee.object).includes("relative") ? ["relative"] : [];
  }
  // Preserve known normalizers, never arbitrary functions of a path.
  if (api !== undefined && /^(?:normalize(?:[A-Z]\w*)?|toPosix)$/u.test(api)) {
    return (node.arguments ?? []).some((arg) => read(arg).includes("relative"))
      ? ["relative"]
      : [];
  }
  return [];
};

// Capture expression origins once, as children leave the native visitor.
// A later assignment must not change the meaning of a previously saved alias.
export const pathValues = (
  source: Source,
  lookup: (binding: Binding) => Origins | undefined
) => {
  const values = new WeakMap<AstNode, Origins>();
  const consequents = new WeakMap<AstNode, Origins>();
  const read: Read = (input) => {
    const node = unwrapExpr(input);
    if (!node) {
      return [];
    }
    const cached = values.get(node);
    if (cached) {
      return cached;
    }
    if (isIdentifier(node)) {
      const binding = bindingOf(source, node);
      const local = binding && lookup(binding);
      if (local) {
        return local;
      }
      if (pathApi(source, node) === "sep") {
        return ["separator"];
      }
    }
    const value = staticString(node);
    return value === undefined ? [] : literalKinds(value);
  };
  return {
    binary(node: BinaryExpressionNode) {
      if (node.operator === "+") {
        values.set(node, combined(read(node.left), read(node.right)));
      }
    },
    call(node: CallExpressionNode) {
      const api = pathApi(source, node.callee);
      values.set(node, callKinds(node, read, api));
      return api;
    },
    conditional(node: ConditionalNode) {
      const consequent = consequents.get(node) ?? read(node.consequent);
      consequents.delete(node);
      values.set(node, union(consequent, read(node.alternate)));
    },
    conditionalConsequent(node: AstNode | null | undefined) {
      if (isConditional(node)) {
        consequents.set(node, read(node.consequent));
      }
    },
    member: (node: MemberExpressionNode) => {
      values.set(
        node,
        pathApi(source, node) === "sep" ? ["separator"] : splitFirst(node, read)
      );
    },
    read,
    template: (node: TemplateLiteralNode) => {
      values.set(node, template(node, read));
    },
  };
};
