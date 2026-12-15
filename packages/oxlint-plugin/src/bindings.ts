import { isIdentifier, unwrapExpr } from "./ast-helpers.ts";
import type {
  AstNode,
  Binding,
  IdentifierNode,
  LexicalScope,
  RuleContext,
} from "./types.ts";

// Look up every reference at its own site. A use of an alias can be in a
// different scope from the expression that first supplied its value.
export const bindingOf = (
  source: RuleContext["sourceCode"],
  node: IdentifierNode
): Binding | undefined => {
  let scope: LexicalScope | null = source.getScope(node);
  while (scope !== null) {
    const binding = scope.set.get(node.name);
    if (binding !== undefined) {
      return binding;
    }
    scope = scope.upper;
  }
  return undefined;
};

export type Source = RuleContext["sourceCode"];

// Retain the originating identifier for imports and destructured bindings.
// Resolve every alias in its own scope, never through a later assignment.
export const stableValue = (
  source: Source,
  input: AstNode | null | undefined
): AstNode | undefined => {
  let node = unwrapExpr(input);
  const seen = new Set<Binding>();
  while (isIdentifier(node)) {
    const binding = bindingOf(source, node);
    if (!binding || binding.defs.length === 0) {
      return node;
    }
    if (
      seen.has(binding) ||
      binding.defs.length !== 1 ||
      binding.references.some((ref) => ref.isWrite() && ref.init !== true)
    ) {
      return undefined;
    }
    seen.add(binding);
    const [def] = binding.defs;
    if (def?.type !== "Variable" || !isIdentifier(def.node.id)) {
      return node;
    }
    node = unwrapExpr(def.node.init);
  }
  return node;
};
