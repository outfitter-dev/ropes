import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { z } from "zod";

import { check, exitCodeOf } from "../src/index.ts";
import type { ReadRequest } from "../src/index.ts";
import { fakeCommand } from "./fake-command.ts";
import { runTestGit } from "./git-env.ts";

export const BETA = ".skillset/skills/beta/SKILL.md";
export const ALPHA = ".skillset/skills/alpha/SKILL.md";

const skill = (name: string, body: string) =>
  `---\nname: ${name}\ndescription: Use ${name}.\n---\n\n${body}\n`;

/** A small Skillset workspace with nothing for lint to report. */
export const WORKSPACE: Readonly<Record<string, string>> = {
  [ALPHA]: skill("alpha", "Body."),
  [BETA]: skill("beta", "Body."),
  "notes.txt": "Notes.\n",
  "ropes.toml":
    "pilot = 0\n[skillset]\nenabled = true\n[markdown]\nenabled = false\npreset = false\n[toml]\nenabled = false\n",
  "skillset.yaml":
    "skillset:\n  name: probe\n  schema: 1\ncompile:\n  targets: [claude, codex]\n",
};

interface Summary {
  errors?: number;
  rulesIncomplete?: number;
  rulesRun?: number;
  warnings?: number;
}
const EXITS = { blocked: 1, incomplete: 2, passed: 0 };

/** What a run of the real tool prints, cut down to the parts Ropes reads. */
export const envelope = (
  status: keyof typeof EXITS = "passed",
  data: Record<string, unknown> = {},
  summary: Summary = {}
) => ({
  changes: [],
  command: "check",
  data: {
    coverage: [
      { evaluated: 2, ruleId: "skill/body-lines", skipped: [], state: "ran" },
      { ruleId: "eval/skill-coverage", skipped: [], state: "disabled" },
    ],
    findings: [],
    schema: "skillset.lint.report@1",
    status,
    summary: {
      errors: 0,
      rulesIncomplete: 0,
      rulesRun: 1,
      warnings: 0,
      ...summary,
    },
    unrecognized: [],
    ...data,
  },
  diagnostics: [],
  exitCode: EXITS[status],
  kind: "diagnostics",
  meta: {},
  ok: status === "passed",
  schemaVersion: "skillset.cli.result@1",
});

export const finding = (
  severity: "error" | "warning",
  file: string | undefined,
  ruleId = "skill/bash-chain",
  line = 6
) => ({
  code: "compiler.own.code",
  message: `${ruleId} is broken`,
  ...(file === undefined ? {} : { range: { line, path: file } }),
  ruleId,
  severity,
});

/** How to start an executable, or a package's script on any platform. */
export const commandLine = (real: string): readonly string[] =>
  real.endsWith(".js") ? [process.execPath, real] : [real];

/** A stand-in that prints `stdout`, or the path of a real executable. */
export interface Engine {
  readonly real?: string;
  readonly exit?: number;
  readonly stdout: string;
  readonly version?: string;
}
export const printed = (
  result: ReturnType<typeof envelope>,
  exit = result.exitCode
): Engine => ({ exit, stdout: JSON.stringify(result) });

export interface Bench {
  readonly root: string;
  readonly run: (request?: Partial<ReadRequest>) => Promise<{
    readonly code: number;
    readonly files: Readonly<Record<string, string>>;
    readonly findings: readonly string[];
    readonly reasons: readonly string[];
  }>;
  /** The arguments of each time lint was started. */
  readonly starts: () => Promise<readonly string[][]>;
}

/** Writes a repository whose installed `skillset` prints what `engine` says. */
export const withWorkspace = async (
  files: Readonly<Record<string, string>>,
  engine: Engine | undefined,
  body: (bench: Bench) => Promise<void>
): Promise<void> => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-sk-")));
  const root = path.join(base, "repo");
  const log = path.join(base, "starts.jsonl");
  try {
    await Promise.all(
      Object.entries({ ".gitignore": "node_modules/\n", ...files }).map(
        ([file, text]) => Bun.write(path.join(root, file), text)
      )
    );
    const installed = path.join(root, "node_modules/.bin/skillset");
    if (engine?.real !== undefined) {
      await fakeCommand(
        installed,
        `const run = require("node:child_process").spawnSync;
const [command, ...rest] = ${JSON.stringify(commandLine(engine.real))};
const { status } = run(command, [...rest, ...process.argv.slice(2)], { stdio: "inherit" });
process.exitCode = status ?? 1;
`
      );
    } else if (engine !== undefined) {
      await fakeCommand(
        installed,
        `const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log(${JSON.stringify(engine.version ?? "0.35.0")});
} else {
  require("node:fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
  process.stdout.write(${JSON.stringify(engine.stdout)});
  process.exitCode = ${engine.exit ?? 0};
}
`
      );
    }
    await runTestGit(root, "init", "-b", "main");
    await runTestGit(root, "add", ".");
    await runTestGit(root, "commit", "-m", "initial");
    await body({
      root,
      run: async (request = {}) => {
        const result = await check({ cwd: root, paths: [], ...request });
        if (!result.ok) {
          throw new Error(JSON.stringify(result.error));
        }
        const { steps } = result.value;
        return {
          code: exitCodeOf(result.value),
          files: Object.fromEntries(
            steps.map(({ path: file, status }) => [file, status])
          ),
          findings: steps.flatMap((step) =>
            step.findings.map(
              ({ enforcement, path: file, range, rule, severity }) =>
                `${file}:${range?.start.line ?? 0} ${severity} ${rule} ${enforcement?.level ?? "blocking"}`
            )
          ),
          reasons: [...new Set(steps.flatMap(({ reason }) => reason ?? []))],
        };
      },
      starts: async () => {
        const file = Bun.file(log);
        const text = (await file.exists()) ? await file.text() : "";
        return text
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => z.array(z.string()).parse(JSON.parse(line)));
      },
    });
  } finally {
    await rm(base, { force: true, recursive: true });
  }
};
