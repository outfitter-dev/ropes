import { isIdentifier } from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { bindingOf } from "./bindings.ts";
import type {
  AstNode,
  BinaryExpressionNode,
  Binding,
  VariableDeclaratorNode,
} from "./types.ts";

export type Origins = readonly (
  | "absolute"
  | "first"
  | "parent"
  | "parentPrefix"
  | "relative"
  | "rootPrefix"
  | "separator"
)[];
type State = Map<Binding, Origins>;

export const union = (a: Origins, b: Origins): Origins => [
  ...new Set([...a, ...b]),
];

// Only keep bindings with path evidence. An unconditional write replaces its
// previous value. At the end of a conditional keep evidence from either arm.
// Nested functions inherit bindings but their writes cannot update the caller.
export const pathFlow = (source: Source) => {
  let current: State = new Map();
  const saved = new WeakMap<AstNode, State>();
  const fork = (node: AstNode) => {
    if (!saved.has(node)) {
      saved.set(node, current);
      current = new Map(current);
    }
  };
  const optional = (node: AstNode) => {
    if (node.parent) {
      fork(node.parent);
    }
  };
  const alternate = (node: AstNode) => {
    const { parent } = node;
    const before = parent && saved.get(parent);
    if (parent && before) {
      saved.set(parent, current);
      current = new Map(before);
    }
  };
  const join = (node: AstNode) => {
    const other = saved.get(node);
    if (!other) {
      return;
    }
    for (const [binding, origins] of other) {
      current.set(binding, union(origins, current.get(binding) ?? []));
    }
    saved.delete(node);
  };
  const restore = (node: AstNode) => {
    current = saved.get(node) ?? current;
    saved.delete(node);
  };
  const write = (name: AstNode | undefined, value: Origins) => {
    if (!isIdentifier(name)) {
      return;
    }
    const binding = bindingOf(source, name);
    if (!binding) {
      return;
    }
    if (value.length === 0) {
      current.delete(binding);
    } else {
      current.set(binding, value);
    }
  };
  return {
    lookup: (binding: Binding) => current.get(binding),
    visitors: (read: (node: AstNode | null | undefined) => Origins) => ({
      ArrowFunctionExpression: fork,
      "ArrowFunctionExpression:exit": restore,
      "AssignmentExpression:exit"(node: BinaryExpressionNode) {
        const value = read(node.right);
        if (node.operator === "=") {
          write(node.left, value);
        } else if (
          node.operator === "&&=" ||
          node.operator === "||=" ||
          node.operator === "??="
        ) {
          write(node.left, union(read(node.left), value));
        } else {
          write(node.left, []);
        }
      },
      CatchClause: fork,
      "CatchClause:exit": join,
      "ConditionalExpression > .alternate": alternate,
      "ConditionalExpression > .consequent": optional,
      "ConditionalExpression:exit": join,
      "ForInStatement > .body": optional,
      "ForInStatement:exit": join,
      "ForOfStatement > .body": optional,
      "ForOfStatement:exit": join,
      // Oxlint visits the update before the body. Its writes are possible
      // on later iterations only. Keep the initial inputs for the first one.
      "ForStatement > .body"(node: AstNode) {
        if (node.parent) {
          join(node.parent);
          fork(node.parent);
        }
      },
      "ForStatement > .update": optional,
      "ForStatement:exit": join,
      FunctionDeclaration: fork,
      "FunctionDeclaration:exit": restore,
      FunctionExpression: fork,
      "FunctionExpression:exit": restore,
      "IfStatement > .alternate": alternate,
      "IfStatement > .consequent": optional,
      "IfStatement:exit": join,
      "LogicalExpression > .right": optional,
      "LogicalExpression:exit": join,
      SwitchCase: fork,
      "SwitchCase:exit": join,
      "VariableDeclarator:exit"(node: VariableDeclaratorNode) {
        if (node.init) {
          write(node.id, read(node.init));
        }
      },
      "WhileStatement > .body": optional,
      "WhileStatement:exit": join,
    }),
  };
};
