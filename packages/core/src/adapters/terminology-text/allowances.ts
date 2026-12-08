import { realpath } from "node:fs/promises";
import path from "node:path";

import type { TerminologyRule } from "../../contracts/terminology.ts";
import { TerminologyAllowFileSchema } from "../../contracts/terminology.ts";

export interface CompiledRule {
  readonly allowancesByFile: ReadonlyMap<string, readonly string[]>;
  readonly allowFiles: ReadonlySet<string>;
  readonly allowOrigins: ReadonlyMap<string, readonly string[]>;
  readonly id: string;
  readonly matchPaths: boolean;
  readonly matcher: RegExp;
  readonly replacement?: string | undefined;
  readonly label: string;
}

const escapeRegex = (literal: string): string =>
  literal.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

const ruleIdFor = (rule: TerminologyRule, index: number): string => {
  if (rule.id !== undefined) {
    return rule.id;
  }
  const base = (rule.term ?? rule.pattern ?? `rule-${index + 1}`)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return base === "" ? `rule-${index + 1}` : base;
};

const normalizePath = (file: string): string =>
  file.replaceAll("\\", "/").replace(/^\.\//u, "");

const isRelativeInside = (candidate: string): boolean => {
  if (candidate === "" || path.isAbsolute(candidate)) {
    return false;
  }
  const normalized = path.posix.normalize(candidate);
  return (
    normalized !== ".." &&
    !normalized.startsWith("../") &&
    !normalized.startsWith("/")
  );
};

export const resolveInsideRoot = async (
  root: string,
  relPath: string
): Promise<
  | { readonly full: string; readonly normalized: string; readonly ok: true }
  | { readonly error: string; readonly ok: false }
> => {
  const normalized = normalizePath(relPath);
  if (!isRelativeInside(normalized)) {
    return {
      error: `terminology path "${relPath}" must stay inside the repository root`,
      ok: false,
    };
  }
  const canonicalRoot = await realpath(root).catch(() => path.resolve(root));
  const candidate = path.resolve(canonicalRoot, normalized);
  const rel = path.relative(canonicalRoot, candidate);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return {
      error: `terminology path "${relPath}" escapes the repository root`,
      ok: false,
    };
  }
  const canonicalTarget = await realpath(candidate).catch(() => null);
  if (canonicalTarget !== null) {
    const canonicalRel = path.relative(canonicalRoot, canonicalTarget);
    if (
      canonicalRel === ".." ||
      canonicalRel.startsWith(`..${path.sep}`) ||
      path.isAbsolute(canonicalRel)
    ) {
      return {
        error: `terminology path "${relPath}" resolves outside the repository root`,
        ok: false,
      };
    }
  }
  return { full: candidate, normalized, ok: true };
};

const loadAllowFile = async (
  root: string,
  relPath: string
): Promise<
  | {
      readonly entries: readonly (readonly [string, readonly string[]])[];
      readonly ok: true;
    }
  | { readonly error: string; readonly ok: false }
> => {
  const located = await resolveInsideRoot(root, relPath);
  if (!located.ok) {
    return located;
  }
  const { full, normalized } = located;
  const file = Bun.file(full);
  if (!(await file.exists())) {
    return {
      error: `terminology allow_file "${normalized}" does not exist`,
      ok: false,
    };
  }
  try {
    const parsed = TerminologyAllowFileSchema.safeParse(
      JSON.parse(await file.text())
    );
    if (!parsed.success) {
      return {
        error: `terminology allow_file "${normalized}" is malformed`,
        ok: false,
      };
    }
    const entries: (readonly [string, readonly string[]])[] = [];
    for (const [target, entry] of Object.entries(parsed.data)) {
      const normalizedTarget = normalizePath(target);
      if (!isRelativeInside(normalizedTarget)) {
        return {
          error: `terminology allow_file "${normalized}" contains escaping target "${target}"`,
          ok: false,
        };
      }
      entries.push([normalizedTarget, entry.lines]);
    }
    return { entries, ok: true };
  } catch (error) {
    return {
      error: `terminology allow_file "${normalized}" could not be read: ${error instanceof Error ? error.message : String(error)}`,
      ok: false,
    };
  }
};

/** Compiles a declarative terminology rule and loads any JSON allowlist files. */
export const compileRule = async (
  root: string,
  rule: TerminologyRule,
  index: number
): Promise<
  | { readonly ok: true; readonly rule: CompiledRule }
  | { readonly error: string; readonly ok: false }
> => {
  const flags = rule.case_sensitive === true ? "u" : "iu";
  let matcher: RegExp;
  try {
    const source =
      rule.term === undefined ? (rule.pattern ?? "") : escapeRegex(rule.term);
    matcher = new RegExp(source, flags);
  } catch (error) {
    return {
      error: `invalid terminology pattern: ${error instanceof Error ? error.message : String(error)}`,
      ok: false,
    };
  }
  const map = new Map<string, string[]>();
  const origins = new Map<string, string[]>();
  const addLines = (
    originFile: string,
    file: string,
    lines: readonly string[]
  ) => {
    const key = normalizePath(file);
    const list = map.get(key) ?? [];
    list.push(...lines);
    map.set(key, list);
    const targets = origins.get(originFile) ?? [];
    if (!targets.includes(key)) {
      targets.push(key);
    }
    origins.set(originFile, targets);
  };
  for (const entry of rule.allow ?? []) {
    if (!isRelativeInside(normalizePath(entry.file))) {
      return {
        error: `terminology allowance target "${entry.file}" must stay inside the repository root`,
        ok: false,
      };
    }
    addLines("ropes.toml", entry.file, entry.lines);
  }
  const allowFiles = new Set<string>();
  const loaded = await Promise.all(
    (rule.allow_files ?? []).map(async (rel) => ({
      loaded: await loadAllowFile(root, rel),
      rel: normalizePath(rel),
    }))
  );
  for (const item of loaded) {
    if (!item.loaded.ok) {
      return item.loaded;
    }
    allowFiles.add(item.rel);
    for (const [target, lines] of item.loaded.entries) {
      addLines(item.rel, target, lines);
    }
  }
  return {
    ok: true,
    rule: {
      allowFiles,
      allowOrigins: origins,
      allowancesByFile: map,
      id: ruleIdFor(rule, index),
      label: rule.term ?? rule.pattern ?? ruleIdFor(rule, index),
      matchPaths: rule.match_paths !== false,
      matcher,
      ...(rule.replacement === undefined
        ? {}
        : { replacement: rule.replacement }),
    },
  };
};
