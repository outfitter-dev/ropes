import path from "node:path";

import type {
  Adapter,
  FileOutcome,
  ProbeResult,
  StepInput,
} from "../adapter.ts";
import { exec } from "../exec.ts";
import { heldTo } from "../pins.ts";
import { parseActionlintOutput } from "./output.ts";

const ID = "actionlint";
const TESTED = ">=1.7.0 <2.0.0";
const VERSION_PATTERN = /^(?<version>\d+\.\d+\.\d+)/mu;
const CONFIG_CANDIDATES = [
  ".github/actionlint.yaml",
  ".github/actionlint.yml",
] as const;

const findActionlintConfig = async (
  root: string,
  sourceRoot?: string
): Promise<string | undefined> => {
  const bases =
    sourceRoot !== undefined && sourceRoot !== root
      ? [root, sourceRoot]
      : [root];
  const candidates = bases.flatMap((base) =>
    CONFIG_CANDIDATES.map((rel) => path.join(base, rel))
  );
  const exists = await Promise.all(
    candidates.map((candidate) => Bun.file(candidate).exists())
  );
  return candidates.find((_, index) => exists[index] === true);
};

export interface ActionlintOptions {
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

const probeActionlint = async (bin: string): Promise<ProbeResult> => {
  try {
    const ran = await exec([bin, "-version"]);
    if (ran.exitCode !== 0) {
      return {
        available: false,
        reason:
          ran.stderr.trim() || `actionlint exited with code ${ran.exitCode}`,
      };
    }
    const version = VERSION_PATTERN.exec(ran.stdout.trim())?.groups?.version;
    if (version === undefined) {
      return { available: false, reason: "could not read actionlint version" };
    }
    if (bin === "actionlint" && Bun.which("shellcheck") === null) {
      return {
        available: false,
        reason:
          "shellcheck is not on PATH; actionlint requires shellcheck to inspect run: blocks",
      };
    }
    return { available: true, version };
  } catch {
    return { available: false, reason: `${bin} is not on PATH` };
  }
};

/**
 * Native GitHub Actions workflow adapter backed by `actionlint` (with its
 * built-in ShellCheck integration enabled for `run:` blocks).
 */
export const actionlintAdapter = (options: ActionlintOptions = {}): Adapter => {
  const bin = options.bin ?? "actionlint";
  const check = async (input: StepInput): Promise<readonly FileOutcome[]> => {
    if (input.paths.length === 0) {
      return [];
    }
    if (bin === "actionlint" && Bun.which("shellcheck") === null) {
      return incompleteAll(
        input.paths,
        "shellcheck is not on PATH; actionlint requires shellcheck to inspect run: blocks"
      );
    }
    const configFile = await findActionlintConfig(input.root, input.sourceRoot);
    const configArgs =
      configFile === undefined ? [] : ["-config-file", configFile];
    let ran: Awaited<ReturnType<typeof exec>>;
    try {
      ran = await exec(
        [
          bin,
          ...configArgs,
          "-format",
          "{{json .}}",
          "-pyflakes=",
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
        ran.stderr.trim() || `actionlint exited with code ${ran.exitCode}`
      );
    }
    if (ran.exitCode === 1 && ran.stdout.trim() === "") {
      return incompleteAll(
        input.paths,
        ran.stderr.trim() || "actionlint failed without JSON findings"
      );
    }
    const parsed = parseActionlintOutput(ran.stdout, input.root, ID);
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
        `actionlint reported findings for unplanned paths: ${unmatched.join(", ")}`
      );
    }
    let matchedCount = 0;
    for (const file of input.paths) {
      matchedCount += parsed.findingsByPath.get(file)?.length ?? 0;
    }
    if (ran.exitCode === 1 && matchedCount === 0) {
      return incompleteAll(
        input.paths,
        ran.stderr.trim() || "actionlint exited 1 with no matched findings"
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
      enabledBy: "workflows.enabled",
      extensions: [".yml", ".yaml"],
      id: ID,
      optIn: true,
      pathPrefixes: [".github/workflows/"],
      platforms: ["darwin", "linux", "win32"],
      programInputs: [".github/actionlint.yaml", ".github/actionlint.yml"],
      tool: "actionlint",
      unit: "workspace",
      ...heldTo(options.version, TESTED),
      writes: false,
    },
    fix: check,
    probe: () => probeActionlint(bin),
  };
};
