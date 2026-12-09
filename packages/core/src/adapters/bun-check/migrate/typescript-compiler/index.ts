import { realpath } from "node:fs/promises";
import path from "node:path";

import { exec } from "../../../exec.ts";
import type {
  AllowedCode,
  Occurrence,
  ReplacedRules,
  ReplacedRulesOf,
  ReplacedRun,
  Replaces,
  RuleDifference,
} from "../../../replaced.ts";

const TOOL = "tsc";
const DIAGNOSTIC_LINE =
  /^(?<file>[^\n]+?)\((?<line>\d+),\d+\):\s+(?:error|warning)\s+(?<code>TS\d+):/u;
const GLOBAL_ERROR_LINE = /^error\s+TS\d+:/mu;

const normalizePath = (
  root: string,
  rawPath: string,
  canonicalRoot?: string
): string => {
  if (!path.isAbsolute(rawPath)) {
    return rawPath.replaceAll("\\", "/").replace(/^\.\//u, "");
  }
  const rel = path.relative(root, rawPath).replaceAll("\\", "/");
  if (canonicalRoot !== undefined && (rel === ".." || rel.startsWith("../"))) {
    return path
      .relative(canonicalRoot, rawPath)
      .replaceAll("\\", "/")
      .replace(/^\.\//u, "");
  }
  return rel.replace(/^\.\//u, "");
};

const parseListedFiles = (
  stdout: string,
  root: string,
  canonicalRoot?: string
): ReadonlySet<string> => {
  const compiled = new Set<string>();
  for (const rawLine of stdout.replaceAll("\r\n", "\n").split("\n")) {
    const trimmed = rawLine.trim();
    if (
      trimmed === "" ||
      DIAGNOSTIC_LINE.test(trimmed) ||
      GLOBAL_ERROR_LINE.test(trimmed)
    ) {
      continue;
    }
    compiled.add(normalizePath(root, trimmed, canonicalRoot));
  }
  return compiled;
};

/** Parses `tsc --noEmit --pretty false` diagnostics into comparable occurrences. */
export const parseTscDiagnostics = (
  output: string,
  root: string,
  canonicalRoot?: string
): Occurrence[] => {
  const occurrences: Occurrence[] = [];
  for (const rawLine of output.replaceAll("\r\n", "\n").split("\n")) {
    const match = DIAGNOSTIC_LINE.exec(rawLine.trim());
    if (match?.groups === undefined) {
      continue;
    }
    const { code, file, line } = match.groups;
    if (file === undefined || line === undefined || code === undefined) {
      continue;
    }
    occurrences.push({
      line: Math.trunc(Number(line)),
      path: normalizePath(root, file, canonicalRoot),
      rule: code,
    });
  }
  return occurrences;
};

const findTscBinary = async (root: string): Promise<string | null> => {
  const local = path.join(root, "node_modules", ".bin", TOOL);
  if (await Bun.file(local).exists()) {
    return local;
  }
  return Bun.which(TOOL);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readCompilerConfig = async (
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

const configRefusal = (
  configFile: string,
  parsedConfig: Record<string, unknown> | null
): ReplacedRun | null => {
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

/**
 * Runs the repository's existing `tsc` read-only (`--noEmit --incremental false --pretty false`)
 * so `rope compare` can compare diagnostics side-by-side against `bun check`.
 */
export const replacesTsc =
  (configFile: string, customBin?: string): Replaces =>
  async (
    root: string,
    paths: readonly string[],
    _allowed: AllowedCode
  ): Promise<ReplacedRun | null> => {
    if (!(await Bun.file(path.join(root, configFile)).exists())) {
      return null;
    }
    const refusal = configRefusal(
      configFile,
      await readCompilerConfig(path.join(root, configFile))
    );
    if (refusal !== null) {
      return refusal;
    }
    const bin = customBin ?? (await findTscBinary(root));
    if (bin === null) {
      return null;
    }
    let ran: Awaited<ReturnType<typeof exec>>;
    try {
      ran = await exec(
        [
          bin,
          "-p",
          configFile,
          "--noEmit",
          "--composite",
          "false",
          "--incremental",
          "false",
          "--pretty",
          "false",
          "--listFiles",
        ],
        root
      );
    } catch {
      return { ok: false, reason: "tsc could not be started", tool: TOOL };
    }
    const canonicalRoot = await realpath(root).catch(() => root);
    const combined = `${ran.stdout}\n${ran.stderr}`;
    const selected = new Set(paths);
    const all = parseTscDiagnostics(combined, root, canonicalRoot);
    const normalizedConfig = normalizePath(root, configFile, canonicalRoot);
    const configDiagnostic = all.find(
      (entry) => entry.path === normalizedConfig || entry.path.endsWith(".json")
    );
    if (
      ran.exitCode !== 0 &&
      (GLOBAL_ERROR_LINE.test(combined) ||
        configDiagnostic !== undefined ||
        all.length === 0)
    ) {
      return {
        ok: false,
        reason:
          combined.trim().split("\n").at(-1) ??
          `tsc exited with code ${ran.exitCode}`,
        tool: TOOL,
      };
    }
    const compiledFiles = parseListedFiles(ran.stdout, root, canonicalRoot);
    const uncovered = paths.filter((file) => !compiledFiles.has(file));
    if (uncovered.length > 0) {
      const sample = uncovered.slice(0, 3).join(", ");
      const extra =
        uncovered.length > 3 ? ` (+${uncovered.length - 3} more)` : "";
      return {
        ok: false,
        reason: `${configFile} did not compile selected file(s): ${sample}${extra}; compare each project config directly`,
        tool: TOOL,
      };
    }
    const findings = all.filter((entry) => selected.has(entry.path));
    return { findings, ok: true, tool: TOOL };
  };

/**
 * Compares `tsc` and `bun check` compiler versions, project references,
 * separate test compiler configs, and compiler options without modifying the checkout.
 */
export const replacedTscRules =
  (configFile: string, customBin?: string): ReplacedRulesOf =>
  async (
    root: string,
    _allowed: AllowedCode
  ): Promise<ReplacedRules | null> => {
    const parsed = await readCompilerConfig(path.join(root, configFile));
    if (parsed === null) {
      return null;
    }
    const bin = customBin ?? (await findTscBinary(root));
    if (bin === null) {
      return null;
    }
    const notes: string[] = [];
    const differences: RuleDifference[] = [];
    if (Array.isArray(parsed.references) && parsed.references.length > 0) {
      notes.push(
        `${configFile} declares ${parsed.references.length} project reference(s) (\`tsc -b\`); verify each referenced package config during cutover.`
      );
    }
    const testConfigFile = configFile.replace(/\.json$/u, ".tests.json");
    if (await Bun.file(path.join(root, testConfigFile)).exists()) {
      notes.push(
        `Found sibling ${testConfigFile}; verify test-only compiler options match ${configFile} before retiring tsc.`
      );
    }
    const compilerOptions = isRecord(parsed.compilerOptions)
      ? parsed.compilerOptions
      : {};
    if (compilerOptions.composite === true) {
      differences.push({
        kind: "option",
        option: "composite",
        replaced: true,
        ropes: false,
        rule: "compilerOptions",
      });
    }
    return {
      differences,
      file: configFile,
      notes,
      ok: true,
      tool: TOOL,
    };
  };
