import { lstat } from "node:fs/promises";
import path from "node:path";

import { loadConfig } from "../config/load.ts";
import { discoverRoot, toRootRelative } from "../config/root.ts";
import type {
  CodemodEngine,
  CodemodReport,
  CodemodRequest,
} from "../contracts/codemod.ts";
import { compileGlobs } from "../policy/glob.ts";
import type { Operation } from "./command.ts";
import { describeConfigError, describeRootError } from "./errors.ts";
import { select } from "./select.ts";

const resolveRuleFile = async (
  root: string,
  cwd: string,
  requested: string
): Promise<
  | { readonly ok: true; readonly ruleFile: string }
  | { readonly error: string; readonly ok: false }
> => {
  const candidates: readonly (readonly [string, string])[] = [
    [cwd, requested],
    [root, path.posix.join(".ropes/codemods", `${requested}.yml`)],
    [root, path.posix.join(".ropes/codemods", `${requested}.yaml`)],
  ];
  const checked = await Promise.all(
    candidates.map(async ([base, candidate]) => {
      const located = await toRootRelative(root, base, candidate);
      if (!located.ok) {
        return null;
      }
      const exists = await Bun.file(path.join(root, located.value)).exists();
      return exists ? located.value : null;
    })
  );
  const matched = checked.find((entry) => entry !== null);
  if (matched !== undefined) {
    return { ok: true, ruleFile: matched };
  }
  return {
    error: `codemod rule "${requested}" was not found inside the repository (checked exact path and .ropes/codemods/<name>.{yml,yaml}).`,
    ok: false,
  };
};

/**
 * Runs a deterministic syntax-tree codemod in `dry-run`, `apply`, or `audit`
 * mode over repository-scoped paths, respecting `exclude` globs from `ropes.toml`.
 */
export const runCodemod = async (
  request: CodemodRequest,
  engine: CodemodEngine
): Promise<Operation<CodemodReport>> => {
  const found = await discoverRoot(request.cwd);
  if (!found.ok) {
    return { error: describeRootError(found.error), ok: false };
  }
  const { root } = found.value;
  const config = await loadConfig(root);
  if (!config.ok) {
    return { error: describeConfigError(config.error), ok: false };
  }
  const rule = await resolveRuleFile(root, request.cwd, request.ruleFile);
  if (!rule.ok) {
    return rule;
  }
  const selected = await select(found.value, request.cwd, request.paths, {
    byName: [],
    kept: [],
  });
  if (!selected.ok) {
    return { error: selected.error, ok: false };
  }
  const isExcluded = compileGlobs(config.value.exclude.value);
  const candidates = [...selected.value.named, ...selected.value.found].filter(
    (file) => !isExcluded(file)
  );
  const fileChecks = await Promise.all(
    candidates.map(async (file) => {
      const info = await lstat(path.join(root, file)).catch(() => null);
      return info !== null && info.isFile() ? file : null;
    })
  );
  const paths = fileChecks.filter((file): file is string => file !== null);
  const report = await engine({
    mode: request.mode,
    paths,
    root,
    ruleFile: rule.ruleFile,
  });
  return { ok: true, value: report };
};
