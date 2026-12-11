import { test } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { snapshot } from "./repo-bench.ts";

const fixtureUserDirectory = new AsyncLocalStorage<string>();

const CLI = new URL("../../cli/src/cli.ts", import.meta.url);

/** The file every proof reads its override from. */
export const CONFIG = [
  "pilot = 0",
  "",
  "[[overrides]]",
  'paths = ["legacy/**"]',
  "",
  "[overrides.markdown]",
  "enabled = false",
  "",
].join("\n");

/**
 * A small repository with a root config, a nested package, a path override
 * and Markdown with known problems. `legacy/old.md` has the same problem as
 * `README.md`, so only the override explains why it is not reported.
 */
export const FILES: Readonly<Record<string, string>> = {
  "README.md": "# Guide\n\n# Second title\n\nText.\n",
  "legacy/old.md": "# Old\n\n# Old again\n\nText.\n",
  "packages/app/docs/notes.md": "# App\n\n\n\nToo many blanks above.\n",
  "packages/app/package.json": '{ "name": "app" }\n',
  "ropes.toml": CONFIG,
};

export interface Ran {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

export interface Checkout {
  readonly root: string;
  /** Runs the `rope` executable in a child process, from `cwd` under the root. */
  readonly rope: (
    args: readonly string[],
    options?: { cwd?: string; path?: string }
  ) => Promise<Ran>;
  readonly files: () => Promise<Record<string, string>>;
}

/**
 * A Git hook exports `GIT_DIR` and friends, which would point the fixture's
 * Git commands at the checkout running the tests. They are left out, and
 * Git is told to read no global or system config, so a developer's ignore
 * file, hooks path or init template cannot change what the fixture holds.
 */
const cleanEnv = (): Record<string, string | undefined> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))
  ),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
});

const spawn = async (
  command: readonly string[],
  cwd: string,
  searchPath?: string
): Promise<Ran> => {
  const shared = fixtureUserDirectory.getStore();
  const userDirectory =
    shared ?? (await mkdtemp(path.join(tmpdir(), "ropes-fixture-user-")));
  try {
    const child = Bun.spawn([...command], {
      cwd,
      env: {
        ...cleanEnv(),
        HOME: userDirectory,
        PATH: searchPath ?? process.env.PATH ?? "",
        XDG_CACHE_HOME: path.join(userDirectory, "cache"),
        XDG_CONFIG_HOME: path.join(userDirectory, "config"),
      },
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { exitCode, stderr, stdout };
  } finally {
    if (shared === undefined) {
      await rm(userDirectory, { force: true, recursive: true });
    }
  }
};

export const fixtureGit = async (
  cwd: string,
  ...args: string[]
): Promise<void> => {
  const ran = await spawn(
    [
      "git",
      "-c",
      "user.name=ropes",
      "-c",
      "user.email=ropes@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "gc.auto=0",
      "-c",
      "maintenance.auto=false",
      ...args,
    ],
    cwd
  );
  if (ran.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${ran.stderr}`);
  }
};

export const runEntry = (
  entry: URL,
  args: readonly string[],
  cwd: string,
  searchPath?: string
): Promise<Ran> =>
  spawn([process.execPath, fileURLToPath(entry), ...args], cwd, searchPath);

export const checkoutAt = (root: string): Checkout => ({
  // Git may create or remove maintenance locks while the checkout is open.
  files: () =>
    snapshot(root, (name) => name !== ".git" && !name.startsWith(".git/")),
  root,
  rope: (args, { cwd = "", path: searchPath } = {}) =>
    runEntry(CLI, args, path.join(root, cwd), searchPath),
});

export interface Fixture {
  readonly main: Checkout;
  /** A linked worktree of the same repository, on its own branch. */
  readonly worktree: () => Promise<Checkout>;
  /** A directory with nothing on it, to stand in for a `PATH` without tools. */
  readonly emptyPath: string;
}

/** Builds the fixture as a real Git repository and removes it afterwards. */
export const withFixture = async <T>(
  body: (fixture: Fixture) => Promise<T>
): Promise<T> => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-acc-")));
  const root = path.join(base, "repo");
  const emptyPath = path.join(base, "no-tools");
  const userDirectory = path.join(base, "user");
  try {
    await Promise.all([
      mkdir(emptyPath, { recursive: true }),
      mkdir(userDirectory, { recursive: true }),
      ...Object.entries(FILES).map(([name, text]) =>
        Bun.write(path.join(root, name), text)
      ),
    ]);
    return await fixtureUserDirectory.run(userDirectory, async () => {
      await fixtureGit(root, "init", "--quiet");
      await fixtureGit(root, "add", "--all");
      await fixtureGit(root, "commit", "--quiet", "--message", "fixture");
      return await body({
        emptyPath,
        main: checkoutAt(root),
        worktree: async () => {
          const linked = path.join(base, "linked");
          await fixtureGit(
            root,
            "worktree",
            "add",
            "--quiet",
            "-b",
            "linked",
            linked
          );
          return checkoutAt(linked);
        },
      });
    });
  } finally {
    await rm(base, { force: true, recursive: true });
  }
};

const TOOLS = ["rumdl", "taplo", "git"].filter(
  (tool) => Bun.which(tool) === null
);

/** A proof that needs the real engines. It says so when it cannot run. */
export const proof = (
  name: string,
  body: (fixture: Fixture) => Promise<void>
) => {
  test(
    name,
    async () => {
      if (TOOLS.length > 0) {
        console.warn(
          `skipped: ${TOOLS.join(" and ")} not on PATH, so "${name}" did not run`
        );
        return;
      }
      await withFixture(body);
    },
    30_000
  );
};

export const json = (ran: Ran): unknown => JSON.parse(ran.stdout);
