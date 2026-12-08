import path from "node:path";

import type {
  Adapter,
  FileOutcome,
  ProbeResult,
  StepInput,
} from "../adapter.ts";
import { exec } from "../exec.ts";
import { whichLocal } from "../local.ts";
import { heldTo } from "../pins.ts";
import { parseBiomeCssOutput } from "./output.ts";

const ID = "biome-css";
const TESTED = ">=2.4.0 <3.0.0";
const VERSION_PATTERN = /Version:\s*(?<version>\d+\.\d+\.\d+)/u;

export interface BiomeCssOptions {
  readonly bin?: string | undefined;
  readonly version?: string | undefined;
}

const incompleteAll = (
  paths: readonly string[],
  reason: string
): FileOutcome[] =>
  paths.map((file) => ({
    findings: [],
    path: file,
    reason,
    status: "incomplete",
  }));

const probeBiome = async (bin: string): Promise<ProbeResult> => {
  try {
    const ran = await exec([bin, "--version"]);
    if (ran.exitCode !== 0) {
      return {
        available: false,
        reason: ran.stderr.trim() || `biome exited with code ${ran.exitCode}`,
      };
    }
    const version = VERSION_PATTERN.exec(ran.stdout)?.groups?.version;
    return version === undefined
      ? { available: false, reason: "could not read biome version" }
      : { available: true, version };
  } catch {
    return { available: false, reason: `${bin} is not on PATH` };
  }
};

const hasLocalConfig = async (root: string): Promise<boolean> => {
  const [json, jsonc] = await Promise.all([
    Bun.file(path.join(root, "biome.json")).exists(),
    Bun.file(path.join(root, "biome.jsonc")).exists(),
  ]);
  return json || jsonc;
};

const resolveBin = (customBin: string | undefined, root?: string): string =>
  customBin ??
  (root === undefined ? null : whichLocal("biome", root)) ??
  whichLocal("biome") ??
  "biome";

/**
 * Opt-in CSS lint adapter backed by Biome CSS with Tailwind v4 directive
 * parsing enabled by default when no repository `biome.json`/`biome.jsonc` exists.
 */
export const biomeCssAdapter = (options: BiomeCssOptions = {}): Adapter => {
  const check = async (input: StepInput): Promise<readonly FileOutcome[]> => {
    if (input.paths.length === 0) {
      return [];
    }
    const bin = resolveBin(options.bin, input.root);
    const defaultFlags = (await hasLocalConfig(input.root))
      ? []
      : ["--css-parse-tailwind-directives=true", "--css-linter-enabled=true"];
    let ran: Awaited<ReturnType<typeof exec>>;
    try {
      ran = await exec(
        [
          bin,
          "lint",
          "--reporter=json",
          "--max-diagnostics=none",
          "--no-errors-on-unmatched",
          ...defaultFlags,
          "--",
          ...input.paths,
        ],
        input.root
      );
    } catch {
      return incompleteAll(input.paths, `${bin} is not on PATH`);
    }
    if (ran.exitCode > 1) {
      return incompleteAll(
        input.paths,
        ran.stderr.trim() || `biome exited with code ${ran.exitCode}`
      );
    }
    const parsed = parseBiomeCssOutput(ran.stdout, input.root, ID);
    if (!parsed.ok) {
      return incompleteAll(input.paths, parsed.reason);
    }
    const planned = new Set(input.paths);
    const unmatched = [...parsed.findingsByPath.keys()].filter(
      (file) => !planned.has(file)
    );
    if (unmatched.length > 0) {
      return incompleteAll(
        input.paths,
        `biome reported diagnostics for unplanned paths: ${unmatched.join(", ")}`
      );
    }
    let matchedCount = 0;
    for (const file of input.paths) {
      matchedCount += parsed.findingsByPath.get(file)?.length ?? 0;
    }
    if (ran.exitCode === 1 && matchedCount === 0) {
      return incompleteAll(
        input.paths,
        ran.stderr.trim() || "biome exited 1 without matched file diagnostics"
      );
    }
    if (
      parsed.processedFiles !== undefined &&
      parsed.processedFiles < input.paths.length
    ) {
      return incompleteAll(
        input.paths,
        `biome processed ${parsed.processedFiles} of ${input.paths.length} planned stylesheets; check native biome.json CSS settings or ignores`
      );
    }
    return input.paths.map((file): FileOutcome => {
      const findings = parsed.findingsByPath.get(file) ?? [];
      return {
        findings,
        path: file,
        status: findings.length === 0 ? "passed" : "findings",
      };
    });
  };

  return {
    check,
    descriptor: {
      diffScope: "program",
      enabledBy: "css.enabled",
      extensions: [".css"],
      id: ID,
      optIn: true,
      platforms: ["darwin", "linux", "win32"],
      programInputs: ["biome.json", "biome.jsonc"],
      tool: "biome",
      unit: "workspace",
      ...heldTo(options.version, TESTED),
      writes: false,
    },
    fix: check,
    probe: (root) => probeBiome(resolveBin(options.bin, root)),
  };
};
