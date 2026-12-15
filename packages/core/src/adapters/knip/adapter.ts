import type {
  Adapter,
  AdapterDescriptor,
  ProbeResult,
  StepInput,
} from "../adapter.ts";
import { exec } from "../exec.ts";
import { heldTo } from "../pins.ts";
import { locate, runKnip } from "./run.ts";

const ID = "knip";

/** Checked against Knip 6.12.2 `--reporter json` output. */
export const SUPPORTED_RANGE = ">=6.0.0 <7.0.0";

export interface KnipOptions {
  /** The executable to look up locally or on PATH. */
  readonly command?: string;
  /** Workspace config filenames that invalidate dead-code analysis under `--changes`. */
  readonly programInputs?: readonly string[];
  /** The exact version the repository pins, when it pins one. */
  readonly version?: string | undefined;
}

const VERSION = /\d+\.\d+\.\d+/u;

/**
 * Workspace-scoped dead-code analysis through Knip. Reports unused files,
 * unused exports, and unused dependencies while preserving authored Knip
 * configs and entry points. Never deletes files or dependencies under `fix`.
 */
export const knipAdapter = (options: KnipOptions = {}): Adapter => {
  const command = options.command ?? ID;
  const descriptor: AdapterDescriptor = {
    ...heldTo(options.version, SUPPORTED_RANGE),
    diffScope: "program",
    enabledBy: "deadcode.enabled",
    extensions: [
      ".ts",
      ".tsx",
      ".mts",
      ".cts",
      ".js",
      ".jsx",
      ".mjs",
      ".cjs",
      ".json",
      ".jsonc",
      ".yaml",
      ".yml",
    ],
    id: ID,
    optIn: true,
    platforms: ["darwin", "linux", "win32"],
    ...(options.programInputs === undefined
      ? {}
      : { programInputs: options.programInputs }),
    tool: ID,
    unit: "workspace",
    writes: false,
  };
  const probe = async (root?: string): Promise<ProbeResult> => {
    const binary = locate(command, root);
    if (binary === null) {
      return {
        available: false,
        reason: `${command} is not installed in the repository or on PATH`,
      };
    }
    const { exitCode, stdout } = await exec([binary, "--version"]);
    const version = VERSION.exec(stdout)?.[0];
    return exitCode === 0 && version !== undefined
      ? { available: true, version }
      : { available: false, reason: `${command} --version did not answer` };
  };
  const run = (input: StepInput) => runKnip(command, input);
  return {
    check: run,
    descriptor,
    fix: run,
    probe,
  };
};
