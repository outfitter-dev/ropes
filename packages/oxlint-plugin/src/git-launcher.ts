import {
  isArrayExpression,
  isCallExpression,
  isIdentifier,
  isLiteral,
  isMemberExpression,
  isObjectExpression,
  isSpreadElement,
  isTemplateLiteral,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import type { Source } from "./bindings.ts";
import { bindingOf, stableValue } from "./bindings.ts";
import { lastProperty } from "./git-env-analysis.ts";
import { moduleReference, selectedMember } from "./module-reference.ts";
import type { AstNode, CallExpressionNode } from "./types.ts";

const launchers = new Set([
  "exec",
  "execFile",
  "execFileAsync",
  "execFileSync",
  "execSync",
  "spawn",
  "spawnSync",
]);
const childNames = new Set(["child", "child_process", "childProcess", "cp"]);

const globalReceiver = (module: string, name: string): boolean => {
  if (module === "child_process") {
    return childNames.has(name);
  }
  return name === (module === "bun" ? "Bun" : module);
};

const fromModule = (mod: string, expected: string): boolean =>
  mod === expected || mod === `node:${expected}`;

const memberOn = (
  source: Source,
  receiver: AstNode | null | undefined,
  mod: string,
  name: string | undefined
): string | undefined => {
  const object = stableValue(source, receiver);
  if (!object) {
    return undefined;
  }
  if (
    isIdentifier(object) &&
    bindingOf(source, object)?.defs[0] === undefined
  ) {
    return globalReceiver(mod, object.name) ? name : undefined;
  }
  const ref = moduleReference(source, object);
  return ref &&
    fromModule(ref.module, mod) &&
    (ref.member === undefined || ref.member === "default")
    ? name
    : undefined;
};

export const apiMember = (
  source: Source,
  input: AstNode | undefined,
  mod: string
): string | undefined => {
  const node = stableValue(source, input);
  if (!node) {
    return undefined;
  }
  if (isIdentifier(node)) {
    if (bindingOf(source, node)?.defs[0] === undefined) {
      return mod === "bun" ? undefined : node.name;
    }
    const def = bindingOf(source, node)?.defs[0];
    if (def?.type === "Variable") {
      const member = selectedMember(def.node.id, node.name);
      return memberOn(source, def.node.init, mod, member);
    }
    const ref = moduleReference(source, node);
    return ref && fromModule(ref.module, mod) ? ref.member : undefined;
  }
  if (!isMemberExpression(node)) {
    return undefined;
  }
  const name =
    node.computed !== true && isIdentifier(node.property)
      ? node.property.name
      : staticString(node.property);
  return memberOn(source, node.object, mod, name);
};

const launcher = (
  source: Source,
  input: AstNode | undefined
): { api: string; node: boolean } | undefined => {
  let node = stableValue(source, input);
  const seen = new Set<AstNode>();
  while (isCallExpression(node)) {
    if (
      seen.has(node) ||
      apiMember(source, node.callee, "util") !== "promisify"
    ) {
      return undefined;
    }
    seen.add(node);
    node = stableValue(source, node.arguments?.[0]);
  }
  const child = apiMember(source, node, "child_process");
  if (child !== undefined && launchers.has(child)) {
    return { api: child, node: true };
  }
  const bun = apiMember(source, node, "bun");
  return bun === "spawn" || bun === "spawnSync"
    ? { api: bun, node: false }
    : undefined;
};

const executable = /^git(?:\.exe)?$/iu;
const shellCommand =
  /^\s*(?:git(?:\.exe)?|"git(?:\.exe)?"|'git(?:\.exe)?')(?=\s|$)/iu;
export const isGitShellText = (node: AstNode | undefined): boolean => {
  if (isTemplateLiteral(node) && node.expressions.length > 0) {
    const prefix = node.quasis[0]?.value.cooked;
    return typeof prefix === "string" && shellCommand.test(`${prefix}?`);
  }
  const text = staticString(node);
  return text !== undefined && shellCommand.test(text);
};

const gitArgv = (source: Source, input: AstNode | undefined): boolean => {
  let node = stableValue(source, input);
  const seen = new Set<AstNode>();
  if (isObjectExpression(node)) {
    node = stableValue(source, lastProperty(source, node, "cmd"));
  }
  while (isArrayExpression(node)) {
    if (seen.has(node)) {
      return false;
    }
    seen.add(node);
    const first = unwrapExpr(node.elements?.[0]);
    if (!isSpreadElement(first)) {
      return executable.test(staticString(stableValue(source, first)) ?? "");
    }
    node = stableValue(source, first.argument);
  }
  return executable.test(staticString(node) ?? "");
};

const optionsFor = (
  source: Source,
  first: AstNode | undefined,
  second: AstNode | undefined,
  third: AstNode | undefined,
  exec: boolean
): AstNode | undefined => {
  if (isObjectExpression(first)) {
    return first;
  }
  return exec || isObjectExpression(stableValue(source, second))
    ? second
    : third;
};

const usesShell = (source: Source, options: AstNode | undefined): boolean => {
  const prop = lastProperty(source, options, "shell");
  if (prop === undefined) {
    return false;
  }
  const shell = stableValue(source, prop);
  if (shell === undefined) {
    return true;
  }
  if (isLiteral(shell)) {
    return Boolean(shell.value);
  }
  if (
    isIdentifier(shell) &&
    shell.name === "undefined" &&
    bindingOf(source, shell)?.defs[0] === undefined
  ) {
    return false;
  }
  return staticString(shell) !== "";
};

export interface GitCall {
  readonly env: AstNode | undefined;
}
export const gitInvocation = (
  source: Source,
  call: CallExpressionNode
): GitCall | undefined => {
  const launch = launcher(source, call.callee);
  if (!launch) {
    return undefined;
  }
  const [command, second, third] = call.arguments ?? [];
  const first = stableValue(source, command);
  const exec = launch.api === "exec" || launch.api === "execSync";
  const options = optionsFor(source, first, second, third, exec);
  const shell = exec || (launch.node && usesShell(source, options));
  if (!(shell ? isGitShellText(first) : gitArgv(source, first))) {
    return undefined;
  }
  return { env: lastProperty(source, options, "env") };
};
