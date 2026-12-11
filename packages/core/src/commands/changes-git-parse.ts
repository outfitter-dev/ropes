import type { RenameEntry } from "../contracts/plan.ts";
import { gitSafeEnv } from "./git-env.ts";
import { gitIndexOverrideFor } from "./git-index-env.ts";

export interface DiffSpec {
  readonly baseRevision?: string;
  readonly changed: readonly string[];
  readonly deleted: readonly string[];
  readonly readsWorktreeBytes?: true;
  readonly renamed: readonly RenameEntry[];
}

export type DiffOutcome =
  | { readonly ok: true; readonly value: DiffSpec }
  | { readonly ok: false; readonly error: string };

export const gitRun = async (
  cwd: string,
  args: readonly string[],
  usesIndex = false
): Promise<{ readonly ok: boolean; readonly stdout: string }> => {
  try {
    const indexOverride = usesIndex
      ? await gitIndexOverrideFor(cwd)
      : undefined;
    const child = Bun.spawn(
      [
        "git",
        "--no-optional-locks",
        "-c",
        "diff.autoRefreshIndex=false",
        "--literal-pathspecs",
        "-C",
        cwd,
        ...args,
      ],
      {
        env: gitSafeEnv(indexOverride),
        stderr: "ignore",
        stdout: "pipe",
      }
    );
    const [stdout, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return { ok: exitCode === 0, stdout };
  } catch {
    return { ok: false, stdout: "" };
  }
};

export const nulEntries = (raw: string): string[] =>
  raw.split("\0").filter((entry) => entry !== "");

export const parseNameStatus = (
  raw: string
): {
  readonly changed: string[];
  readonly deleted: string[];
  readonly renamed: RenameEntry[];
} => {
  const tokens = raw.split("\0");
  const changed: string[] = [];
  const deleted: string[] = [];
  const renamed: RenameEntry[] = [];
  let index = 0;
  while (index < tokens.length) {
    const status = tokens[index] ?? "";
    index += 1;
    if (status === "") {
      continue;
    }
    const [kind] = status;
    if (kind === "R" || kind === "C") {
      const from = tokens[index] ?? "";
      const to = tokens[index + 1] ?? "";
      index += 2;
      if (kind === "R" && from !== "" && to !== "") {
        renamed.push({ from, to });
      }
      if (to !== "") {
        changed.push(to);
      }
      continue;
    }
    const file = tokens[index] ?? "";
    index += 1;
    if (file === "") {
      continue;
    }
    if (kind === "D") {
      deleted.push(file);
    } else {
      changed.push(file);
    }
  }
  return { changed, deleted, renamed };
};

export const resolveCommit = async (
  cwd: string,
  ref: string
): Promise<string | null> => {
  const resolved = await gitRun(cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${ref}^{commit}`,
  ]);
  const sha = resolved.stdout.trim();
  return resolved.ok && sha !== "" ? sha : null;
};

export const runNameStatus = async (
  cwd: string,
  args: readonly string[],
  errorMessage: string,
  usesIndex = false
): Promise<
  | { readonly ok: true; readonly value: ReturnType<typeof parseNameStatus> }
  | { readonly ok: false; readonly error: string }
> => {
  const diff = await gitRun(
    cwd,
    ["diff", "--name-status", "-z", "-M", "--relative", ...args, "--", "."],
    usesIndex
  );
  return diff.ok
    ? { ok: true, value: parseNameStatus(diff.stdout) }
    : { error: errorMessage, ok: false };
};
