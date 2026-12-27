import type { Adapter, ProbeResult, StepInput } from "../adapter.ts";
import { allIncomplete } from "../batch.ts";
import { exec } from "../exec.ts";
import type { Exit } from "../exec.ts";
import { whichLocal } from "../local.ts";
import { heldTo } from "../pins.ts";
import { MANIFEST, SOURCE } from "./findings.ts";
import { answer } from "./outcomes.ts";
import { readReport } from "./report.ts";

/**
 * The first published version whose report this adapter was checked against.
 * Stable releases before it have no lint.
 */
export const SUPPORTED_RANGE = ">=0.35.0-next.3 <1.0.0";

const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/u;

export interface SkillsetLintOptions {
  /** The executable to look up in the repository's packages, then on PATH. */
  readonly command?: string;
  /** The exact version the repository pins, when it pins one. */
  readonly version?: string | undefined;
}

/** A file that is found and cannot be started reads like any other failure. */
const start = async (
  argv: readonly string[],
  cwd?: string
): Promise<Exit | { readonly failed: string }> => {
  try {
    return await exec(argv, cwd);
  } catch (error) {
    return { failed: error instanceof Error ? error.message : String(error) };
  }
};

/**
 * Skillset lint over one workspace. Skillset decides what a rule means, how
 * severe it is and what it covers. This adapter starts it once, shows the
 * answer, and calls anything it cannot verify incomplete.
 */
export const skillsetLintAdapter = (
  options: SkillsetLintOptions = {}
): Adapter => {
  const command = options.command ?? SOURCE;
  const missing = `${command} is not installed in the repository or on PATH`;
  const probe = async (root?: string): Promise<ProbeResult> => {
    const binary = whichLocal(command, root);
    if (binary === null) {
      return { available: false, reason: missing };
    }
    const ran = await start([binary, "--version"], root);
    const version = "failed" in ran ? "" : ran.stdout.trim();
    return !("failed" in ran) && ran.exitCode === 0 && VERSION.test(version)
      ? { available: true, version }
      : { available: false, reason: `${command} --version did not answer` };
  };
  /** One start for the whole workspace. It is never retried. */
  const run = async (input: StepInput) => {
    const binary = whichLocal(command, input.root);
    if (binary === null) {
      return allIncomplete(input, missing);
    }
    const ran = await start(
      [binary, "check", "--only", "lint", "--json", "--root", input.root],
      input.root
    );
    return "failed" in ran
      ? allIncomplete(input, `${command} could not be started: ${ran.failed}`)
      : answer(readReport(ran), input);
  };
  return {
    check: run,
    descriptor: {
      ...heldTo(options.version, SUPPORTED_RANGE),
      contributesDefaultScope: true,
      // A policy, a rule package or an included file anywhere in the
      // repository can change what lint finds in a file that did not change.
      diffScope: "program",
      enabledBy: "skillset.enabled",
      extensions: ["*"],
      id: SOURCE,
      optIn: true,
      owns: [MANIFEST],
      pathPrefixes: [".skillset/", "skillset."],
      platforms: ["darwin", "linux", "win32"],
      programInputs: ["*"],
      tool: SOURCE,
      undivided: true,
      unit: "workspace",
      writes: false,
    },
    fix: run,
    probe,
  };
};
