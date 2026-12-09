import {
  calleeName,
  isArrayExpression,
  isCallExpression,
  isIdentifier,
  isMemberExpression,
  isObjectExpression,
  isProperty,
  isSpreadElement,
  isTemplateLiteral,
  propertyName,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import type {
  AstNode,
  CallExpressionNode,
  FunctionLikeNode,
  ObjectExpressionNode,
} from "./types.ts";

export const SPAWN_CALLEES = new Set([
  "exec",
  "execFile",
  "execFileAsync",
  "execFileSync",
  "execSync",
  "spawn",
  "spawnSync",
]);

const SHELL_CALLEES = new Set(["exec", "execAsync", "execSync"]);

export interface Binding {
  readonly init: AstNode | null;
  readonly scopes: readonly Scope[];
}

export type Scope = Map<string, Binding>;

export interface ScopedObject {
  readonly node: ObjectExpressionNode;
  readonly scopes: readonly Scope[];
}

export type PropertyOutcome =
  | { readonly kind: "absent" }
  | {
      readonly kind: "found";
      readonly scopes: readonly Scope[];
      readonly value: AstNode;
    }
  | { readonly kind: "unknown" };

const lookupScope = (
  scopes: readonly Scope[],
  name: string
): Binding | undefined => {
  for (let index = scopes.length - 1; index >= 0; index -= 1) {
    const scope = scopes[index];
    if (scope !== undefined && scope.has(name)) {
      return scope.get(name);
    }
  }
  return undefined;
};

const resolveObject = (
  node: AstNode | null | undefined,
  scopes: readonly Scope[],
  seenBindings = new Set<Binding>()
): ScopedObject | undefined => {
  const expr = unwrapExpr(node);
  if (isObjectExpression(expr)) {
    return { node: expr, scopes };
  }
  if (isIdentifier(expr)) {
    const binding = lookupScope(scopes, expr.name);
    if (
      binding !== undefined &&
      binding.init !== null &&
      !seenBindings.has(binding)
    ) {
      seenBindings.add(binding);
      return resolveObject(binding.init, binding.scopes, seenBindings);
    }
  }
  return undefined;
};

/**
 * Resolves the last effective value of `name` in an object expression,
 * distinguishing absent vs unknown overrides across nested spreads and
 * guarding against cyclic or shadowed bindings.
 */
export const findPropertyOutcome = (
  obj: ObjectExpressionNode,
  name: string,
  scopes: readonly Scope[] = [],
  seenObjects = new Set<ObjectExpressionNode>(),
  seenBindings = new Set<Binding>()
): PropertyOutcome => {
  if (seenObjects.has(obj)) {
    return { kind: "unknown" };
  }
  const nextSeenObjects = new Set([...seenObjects, obj]);
  let state: PropertyOutcome = { kind: "absent" };
  for (const prop of obj.properties ?? []) {
    if (isProperty(prop) && propertyName(prop) === name) {
      state =
        prop.value === undefined
          ? { kind: "unknown" }
          : { kind: "found", scopes, value: prop.value };
      continue;
    }
    if (isSpreadElement(prop)) {
      const spreadSeen = new Set(seenBindings);
      const spreadObj = resolveObject(prop.argument, scopes, spreadSeen);
      if (spreadObj === undefined) {
        state = { kind: "unknown" };
      } else {
        const nested = findPropertyOutcome(
          spreadObj.node,
          name,
          spreadObj.scopes,
          nextSeenObjects,
          spreadSeen
        );
        if (nested.kind !== "absent") {
          state = nested;
        }
      }
    }
  }
  return state;
};

export const findProperty = (
  obj: ObjectExpressionNode,
  name: string,
  scopes: readonly Scope[] = []
):
  | { readonly scopes: readonly Scope[]; readonly value: AstNode }
  | undefined => {
  const outcome = findPropertyOutcome(obj, name, scopes);
  return outcome.kind === "found"
    ? { scopes: outcome.scopes, value: outcome.value }
    : undefined;
};

export const isShellSpawn = (apiName: string): boolean =>
  SHELL_CALLEES.has(apiName);

export const startsWithGit = (
  node: AstNode | null | undefined,
  scopes: readonly Scope[],
  shellApi = false,
  seenBindings = new Set<Binding>()
): boolean => {
  const expr = unwrapExpr(node);
  if (expr === undefined) {
    return false;
  }
  const literal = staticString(expr);
  if (literal !== undefined) {
    return literal === "git" || /^git(?:\s|$)/u.test(literal.trim());
  }
  if (shellApi && isTemplateLiteral(expr)) {
    const head = expr.quasis[0]?.value.cooked ?? "";
    return /^git(?:\s|$)/u.test(head.trimStart());
  }
  if (isArrayExpression(expr)) {
    return staticString(expr.elements?.[0]) === "git";
  }
  if (isObjectExpression(expr)) {
    const cmd = findProperty(expr, "cmd", scopes);
    return (
      cmd !== undefined &&
      startsWithGit(cmd.value, cmd.scopes, shellApi, seenBindings)
    );
  }
  if (isIdentifier(expr)) {
    const binding = lookupScope(scopes, expr.name);
    if (
      binding !== undefined &&
      binding.init !== null &&
      !seenBindings.has(binding)
    ) {
      seenBindings.add(binding);
      return startsWithGit(
        binding.init,
        binding.scopes,
        shellApi,
        seenBindings
      );
    }
  }
  return false;
};

export const isSanitizedEnv = (
  node: AstNode | null | undefined,
  sanitizers: ReadonlySet<string>,
  scopes: readonly Scope[],
  seenBindings = new Set<Binding>()
): boolean => {
  const expr = unwrapExpr(node);
  if (expr === undefined) {
    return false;
  }
  if (isCallExpression(expr)) {
    const name = calleeName(expr);
    return name !== undefined && sanitizers.has(name);
  }
  if (isIdentifier(expr)) {
    if (sanitizers.has(expr.name)) {
      return true;
    }
    const binding = lookupScope(scopes, expr.name);
    if (
      binding !== undefined &&
      binding.init !== null &&
      !seenBindings.has(binding)
    ) {
      seenBindings.add(binding);
      return isSanitizedEnv(
        binding.init,
        sanitizers,
        binding.scopes,
        seenBindings
      );
    }
    return false;
  }
  if (isObjectExpression(expr)) {
    let hasSanitizerSpread = false;
    for (const prop of expr.properties ?? []) {
      if (isSpreadElement(prop)) {
        if (
          !isSanitizedEnv(
            prop.argument,
            sanitizers,
            scopes,
            new Set(seenBindings)
          )
        ) {
          return false;
        }
        hasSanitizerSpread = true;
      } else if (isProperty(prop)) {
        const key = propertyName(prop);
        if (key === undefined || key.startsWith("GIT_")) {
          return false;
        }
      }
    }
    return hasSanitizerSpread;
  }
  return false;
};

export const optionsFor = (
  node: CallExpressionNode,
  scopes: readonly Scope[]
): ScopedObject | undefined => {
  const args = node.arguments ?? [];
  for (let index = args.length - 1; index >= 0; index -= 1) {
    const resolved = resolveObject(args[index], scopes);
    if (resolved !== undefined) {
      return resolved;
    }
  }
  return undefined;
};

/** Returns the canonical spawn API name when `node` invokes a known subprocess API. */
export const spawnApiOf = (
  node: CallExpressionNode,
  childProcessNamespaces: ReadonlySet<string>,
  spawnAliases: ReadonlyMap<string, string>
): string | undefined => {
  const callee = unwrapExpr(node.callee);
  if (isIdentifier(callee)) {
    const aliased = spawnAliases.get(callee.name);
    if (aliased !== undefined) {
      return aliased;
    }
    return SPAWN_CALLEES.has(callee.name) ? callee.name : undefined;
  }
  if (
    isMemberExpression(callee) &&
    callee.computed !== true &&
    isIdentifier(callee.property) &&
    SPAWN_CALLEES.has(callee.property.name)
  ) {
    const receiver = unwrapExpr(callee.object);
    if (
      isIdentifier(receiver) &&
      (receiver.name === "Bun" || childProcessNamespaces.has(receiver.name))
    ) {
      return callee.property.name;
    }
  }
  return undefined;
};

export const pushFunctionScope = (
  scopes: Scope[],
  node: FunctionLikeNode
): void => {
  const scope: Scope = new Map();
  const snapshot = [...scopes, scope];
  for (const param of node.params ?? []) {
    if (isIdentifier(param)) {
      scope.set(param.name, { init: null, scopes: snapshot });
    }
  }
  scopes.push(scope);
};
