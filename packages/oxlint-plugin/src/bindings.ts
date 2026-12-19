import type {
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
