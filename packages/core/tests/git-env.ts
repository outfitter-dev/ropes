import { devNull } from "node:os";

import { REPO_TARGETING_GIT_ENV_VARS } from "../src/commands/git-env.ts";

/**
 * Repository-targeting Git variables exported by Git hooks such as `lefthook`
 * `pre-push` / `pre-commit` that hijack `git -C` and `git init` calls.
 */
export const HOOK_TARGETING_GIT_ENV_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_SUPER_PREFIX",
] as const;

export const TEST_GIT_IDENTITY: Readonly<Record<string, string>> = {
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_AUTHOR_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
};

/**
 * Returns a sanitized `process.env` copy for test `git` subprocesses: strips
 * all inherited `GIT_*` variables (including `HOOK_TARGETING_GIT_ENV_VARS`),
 * disables global/system Git config, and applies optional overrides.
 */
export const testGitEnv = (
  overrides?: Readonly<Record<string, string | undefined>>
): Record<string, string | undefined> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))
  ),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  ...overrides,
});

/** Temporarily clears repo-targeting `GIT_*` vars and applies `overrides` around `body`. */
export const withSanitizedGitEnv = async (
  overrides: Readonly<Record<string, string | undefined>>,
  body: () => void | Promise<void>
): Promise<void> => {
  const keys = new Set<string>([
    ...REPO_TARGETING_GIT_ENV_VARS,
    ...Object.keys(overrides),
  ]);
  const previous = new Map<string, string | undefined>();
  for (const key of keys) {
    previous.set(key, process.env[key]);
    const value = key in overrides ? overrides[key] : undefined;
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  try {
    await body();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  }
};

/** Runs `git -C <cwd> ...args` with sanitized test identity and environment. */
export const runTestGit = async (
  cwd: string,
  ...args: string[]
): Promise<string> => {
  const proc = Bun.spawn(["git", "-C", cwd, ...args], {
    env: testGitEnv(TEST_GIT_IDENTITY),
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${code}): ${stderr}`);
  }
  return stdout.trim();
};
