import { afterEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import path from "node:path";

import { filesUnder } from "../src/commands/files.ts";
import {
  gitReadOnlyEnv,
  gitSafeEnv,
  REPO_TARGETING_GIT_ENV_VARS,
} from "../src/commands/git-env.ts";
import { check } from "../src/index.ts";
import {
  HOOK_TARGETING_GIT_ENV_VARS,
  runTestGit,
  testGitEnv,
} from "./git-env.ts";

const cleanupDirs: string[] = [];

afterEach(async () => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { force: true, recursive: true });
    }
  }
});

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  cleanupDirs.push(dir);
  return dir;
};

const withAmbientGitEnv = async (
  envOverrides: Readonly<Record<string, string>>,
  body: () => void | Promise<void>
): Promise<void> => {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(envOverrides)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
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

test("gitSafeEnv, gitReadOnlyEnv, and testGitEnv strip hook-targeting GIT_* variables", async () => {
  await withAmbientGitEnv(
    {
      GIT_ALTERNATE_OBJECT_DIRECTORIES: "/tmp/alt-objects",
      GIT_COMMON_DIR: "/tmp/common",
      GIT_CONFIG_GLOBAL: "/tmp/user-gitconfig",
      GIT_DIR: "/tmp/hook-git-dir",
      GIT_GRAFT_FILE: "/tmp/graft",
      GIT_IMPLICIT_WORK_TREE: "1",
      GIT_INDEX_FILE: "/tmp/hook-index",
      GIT_NAMESPACE: "refs/namespaces/hook",
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_OBJECT_DIRECTORY: "/tmp/hook-objects",
      GIT_PREFIX: "nested/",
      GIT_QUARANTINE_PATH: "/tmp/quarantine",
      GIT_REPLACE_REF_BASE: "refs/custom/",
      GIT_SHALLOW_FILE: "/tmp/shallow",
      GIT_SUPER_PREFIX: "sub/",
      GIT_WORK_TREE: "/tmp/hook-work-tree",
    },
    () => {
      const safe = gitSafeEnv();
      for (const name of REPO_TARGETING_GIT_ENV_VARS) {
        expect(safe[name]).toBeUndefined();
      }
      for (const name of HOOK_TARGETING_GIT_ENV_VARS) {
        expect(REPO_TARGETING_GIT_ENV_VARS).toContain(name);
      }
      expect(safe.GIT_CONFIG_GLOBAL).toBe("/tmp/user-gitconfig");

      const readOnly = gitReadOnlyEnv();
      for (const name of REPO_TARGETING_GIT_ENV_VARS) {
        expect(readOnly[name]).toBeUndefined();
      }
      expect(readOnly.GIT_CONFIG_GLOBAL).toBe(devNull);
      expect(readOnly.GIT_CONFIG_NOSYSTEM).toBe("1");

      const testEnv = testGitEnv({ GIT_AUTHOR_NAME: "Override" });
      for (const name of REPO_TARGETING_GIT_ENV_VARS) {
        expect(testEnv[name]).toBeUndefined();
      }
      expect(testEnv.GIT_CONFIG_GLOBAL).toBe(devNull);
      expect(testEnv.GIT_CONFIG_NOSYSTEM).toBe("1");
      expect(testEnv.GIT_AUTHOR_NAME).toBe("Override");
    }
  );
});

test("ambient hook GIT_* variables do not hijack test repo creation or production git commands", async () => {
  const outer = await makeTempDir("ropes-git-outer-");
  const inner = await makeTempDir("ropes-git-inner-");

  await Bun.write(path.join(outer, "outer.txt"), "outer\n");
  await runTestGit(outer, "init", "-b", "main");
  await runTestGit(outer, "add", ".");
  await runTestGit(outer, "commit", "-m", "outer initial");

  const outerHead = await runTestGit(outer, "rev-parse", "HEAD");
  const outerGitDir = path.join(outer, ".git");

  await withAmbientGitEnv(
    {
      GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(outerGitDir, "objects"),
      GIT_COMMON_DIR: outerGitDir,
      GIT_DIR: outerGitDir,
      GIT_INDEX_FILE: path.join(outerGitDir, "index"),
      GIT_NAMESPACE: "refs/namespaces/outer",
      GIT_OBJECT_DIRECTORY: path.join(outerGitDir, "objects"),
      GIT_SUPER_PREFIX: "outer/",
      GIT_WORK_TREE: outer,
    },
    async () => {
      await Bun.write(
        path.join(inner, "ropes.toml"),
        'pilot = 0\ninclude = ["inner.txt"]\n'
      );
      await Bun.write(path.join(inner, "inner.txt"), "initial\n");
      await runTestGit(inner, "init", "-b", "inner-branch");
      await runTestGit(inner, "add", ".");
      await runTestGit(inner, "commit", "-m", "inner initial");

      expect(await runTestGit(inner, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "inner-branch"
      );

      await Bun.write(path.join(inner, "inner.txt"), "changed\n");

      const files = await filesUnder({ root: inner, vcsRoot: inner }, "");
      expect(files).toContain("inner.txt");
      expect(files).not.toContain("outer.txt");

      const checked = await check({
        changes: "uncommitted",
        cwd: inner,
        paths: [],
      });
      expect(checked.ok).toBe(true);
      if (checked.ok) {
        expect(checked.value.plan.root).toBe(inner);
        expect(checked.value.plan.selection).toMatchObject({
          kind: "changes",
          selector: "uncommitted",
        });
      }
    }
  );

  expect(await runTestGit(outer, "rev-parse", "HEAD")).toBe(outerHead);
  expect(await runTestGit(outer, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
    "main"
  );
  expect(await runTestGit(outer, "status", "--porcelain")).toBe("");
  expect(
    await runTestGit(outer, "config", "--bool", "--get", "core.bare")
  ).toBe("false");
});
