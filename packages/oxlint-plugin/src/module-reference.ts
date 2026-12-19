import {
  isCallExpression,
  isIdentifier,
  isProperty,
  propertyName,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import { bindingOf } from "./bindings.ts";
import type {
  AstNode,
  Definition,
  ObjectExpressionNode,
  RuleContext,
} from "./types.ts";

interface ModuleReference {
  readonly module: string;
  readonly member?: string;
}

const requiredModule = (
  source: RuleContext["sourceCode"],
  input: AstNode | null | undefined
): string | undefined => {
  const node = unwrapExpr(input);
  if (
    !isCallExpression(node) ||
    !isIdentifier(node.callee) ||
    node.callee.name !== "require" ||
    bindingOf(source, node.callee)?.defs[0] !== undefined
  ) {
    return undefined;
  }
  return staticString(node.arguments?.[0]);
};

const isObjectPattern = (
  node: AstNode | undefined
): node is ObjectExpressionNode => node?.type === "ObjectPattern";
export const selectedMember = (
  pattern: AstNode | undefined,
  name: string
): string | undefined => {
  if (!isObjectPattern(pattern)) {
    return undefined;
  }
  for (const prop of pattern.properties ?? []) {
    if (
      isProperty(prop) &&
      isIdentifier(prop.value) &&
      prop.value.name === name
    ) {
      return propertyName(prop);
    }
  }
  return undefined;
};

const importReference = (
  def: Extract<Definition, { type: "ImportBinding" }>
): ModuleReference | undefined => {
  if ("moduleReference" in def.node) {
    const mod = staticString(def.node.moduleReference?.expression);
    return mod === undefined ? undefined : { module: mod };
  }
  if (!("source" in def.parent)) {
    return undefined;
  }
  const mod = staticString(def.parent.source);
  if (mod === undefined) {
    return undefined;
  }
  if (def.node.type === "ImportDefaultSpecifier") {
    return { member: "default", module: mod };
  }
  if ("imported" in def.node && def.node.imported !== undefined) {
    return { member: def.node.imported.name, module: mod };
  }
  return { module: mod };
};

// Import and require sites establish origin. Only simple object bindings
// select a single export, never a rest, a default initializer or a nested key.
export const moduleReference = (
  source: RuleContext["sourceCode"],
  node: AstNode
): ModuleReference | undefined => {
  if (!isIdentifier(node)) {
    const mod = requiredModule(source, node);
    return mod === undefined ? undefined : { module: mod };
  }
  const binding = bindingOf(source, node);
  const def = binding?.defs[0];
  if (def?.type === "ImportBinding") {
    return importReference(def);
  }
  if (
    def?.type !== "Variable" ||
    binding?.defs.length !== 1 ||
    binding.references.some((r) => r.isWrite() && r.init !== true)
  ) {
    return undefined;
  }
  const mod = requiredModule(source, def.node.init);
  const member = selectedMember(def.node.id, node.name);
  return mod === undefined || member === undefined
    ? undefined
    : { member, module: mod };
};
