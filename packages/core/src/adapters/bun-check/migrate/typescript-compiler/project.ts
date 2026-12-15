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
