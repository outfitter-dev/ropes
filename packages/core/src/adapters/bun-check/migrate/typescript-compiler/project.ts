import { readdir } from "node:fs/promises";
import path from "node:path";

import type { ReplacedRun } from "../../../replaced.ts";

export const TOOL = "tsc";

export const findTscBinary = async (root: string): Promise<string | null> => {
  const local = path.join(root, "node_modules", ".bin", TOOL);
  if (await Bun.file(local).exists()) {
    return local;
  }
  return Bun.which(TOOL);
};

// A plain --noEmit still lets incremental or composite builds write state.
export const readOnlyProject = (bin: string, config: string) => [
  bin,
  "-p",
  config,
  "--noEmit",
  "--composite",
  "false",
  "--incremental",
  "false",
  // These are paths. TypeScript clears them with null, even when inherited.
  "--generateTrace",
  "null",
  "--generateCpuProfile",
  "null",
  "--pretty",
  "false",
];

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readCompilerConfig = async (
  filePath: string
): Promise<Record<string, unknown> | null> => {
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return null;
  }
  try {
    const parsed: unknown = Bun.JSONC.parse(await file.text());
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const configRefusal = (
  configFile: string,
  parsedConfig: Record<string, unknown> | null
): Extract<ReplacedRun, { ok: false }> | null => {
  if (parsedConfig === null) {
    return null;
  }
  const hasRefs =
    Array.isArray(parsedConfig.references) &&
    parsedConfig.references.length > 0;
  const emptyFiles =
    Array.isArray(parsedConfig.files) && parsedConfig.files.length === 0;
  const noInclude =
    !Array.isArray(parsedConfig.include) || parsedConfig.include.length === 0;
  if (hasRefs && (emptyFiles || noInclude)) {
    return {
      ok: false,
      reason: `${configFile} is a references-only project config; compare each referenced package config directly`,
      tool: TOOL,
    };
  }
  const opts = isRecord(parsedConfig.compilerOptions)
    ? parsedConfig.compilerOptions
    : {};
  if (opts.composite === true || typeof opts.tsBuildInfoFile === "string") {
    return {
      ok: false,
      reason: `${configFile} sets composite or tsBuildInfoFile, which tsc can write even with --noEmit`,
      tool: TOOL,
    };
  }
  return null;
};

const isEmptyList = (value: unknown): boolean =>
  Array.isArray(value) && value.length === 0;

// A shared base config with an empty `include`, no `files` and no references
// lists no inputs of its own, so leaving it unnamed checks nothing less.
// `extends` can hand down `files` that an empty `include` does not clear, so
// a config that extends another must set `files` to an empty list itself.
const listsNoInputs = async (root: string, file: string): Promise<boolean> => {
  const parsed = await readCompilerConfig(path.join(root, file));
  return (
    parsed !== null &&
    isEmptyList(parsed.include) &&
    (isEmptyList(parsed.files) ||
      (parsed.files === undefined && parsed.extends === undefined)) &&
    (parsed.references === undefined || isEmptyList(parsed.references))
  );
};

// File-mode checking consults the nearest compiler config even when Git
// ignores it. Include excluded workspace files from disjoint projects and
// compiler inputs outside Git. Search each parent directory only once.
export const otherProject = async (
  root: string,
  configFile: string,
  present: readonly string[],
  inputs: readonly string[],
  preset: string | undefined,
  named: readonly string[] = []
): Promise<string | undefined> => {
  // A named `<family>.app.json` still finds `<family>.test.json`: the family
  // is the name before its first dot, not the named project's whole stem.
  const stem = (path.parse(configFile).name.split(".")[0] ?? "").toLowerCase();
  const matches = (file: string) => {
    const name = path.posix.basename(file).toLowerCase();
    return (
      file !== configFile &&
      file !== preset &&
      !named.includes(file) &&
      name.startsWith(stem) &&
      name.endsWith(".json")
    );
  };
  for (const file of present) {
    if (matches(file) && !(await listsNoInputs(root, file))) {
      return file;
    }
  }
  const seen = new Set<string>();
  for (const input of [...present, ...inputs]) {
    let directory = path.posix.dirname(input);
    while (!seen.has(directory)) {
      seen.add(directory);
      const entries = await readdir(path.join(root, directory));
      for (const name of entries) {
        const file = path.posix.join(directory, name);
        if (matches(file) && !(await listsNoInputs(root, file))) {
          return file;
        }
      }
      directory = path.posix.dirname(directory);
    }
  }
  return undefined;
};
