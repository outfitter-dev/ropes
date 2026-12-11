import { afterEach, expect, test } from "bun:test";
import { copyFile, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { selectChanges } from "../src/commands/changes.ts";
import { filesUnder } from "../src/commands/files.ts";
import { gitIndexOverrideFor } from "../src/commands/git-index-env.ts";
import type { RepoRoot } from "../src/contracts/root.ts";
import { check } from "../src/index.ts";
import { runTestGit, testGitEnv, withSanitizedGitEnv } from "./git-env.ts";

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

test("preserves valid alternate GIT_INDEX_FILE for the target checkout across staged selection and file listing", async () => {
  const repo = await makeTempDir("ropes-same-index-");
  await Bun.write(path.join(repo, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(repo, "committed.txt"), "one\n");
  await runTestGit(repo, "init", "-b", "main");
  await runTestGit(repo, "add", ".");
  await runTestGit(repo, "commit", "-m", "initial");

  const altIndex = path.join(repo, ".git", "next-index");
  await copyFile(path.join(repo, ".git", "index"), altIndex);
  await Bun.write(path.join(repo, "staged-in-alt.txt"), "two\n");
  // Add staged-in-alt.txt only to altIndex, leaving the default .git/index clean against HEAD.
  const staged = Bun.spawnSync(
    ["git", "-C", repo, "add", "--intent-to-add", "--", "staged-in-alt.txt"],
    { env: testGitEnv({ GIT_INDEX_FILE: altIndex }) }
  );
  expect(staged.exitCode).toBe(0);
  const addContent = Bun.spawnSync(
    ["git", "-C", repo, "add", "--", "staged-in-alt.txt"],
    { env: testGitEnv({ GIT_INDEX_FILE: altIndex }) }
  );
  expect(addContent.exitCode).toBe(0);
  // Make default index differ so stripping GIT_INDEX_FILE would hide staged-in-alt.txt.
  expect(await runTestGit(repo, "diff", "--cached", "--name-only")).toBe("");

  await withSanitizedGitEnv(
    {
      GIT_DIR: path.join(repo, ".git"),
      GIT_INDEX_FILE: altIndex,
      GIT_WORK_TREE: repo,
    },
    async () => {
      expect(await gitIndexOverrideFor(repo)).toEqual({
        GIT_INDEX_FILE: altIndex,
      });

      const dotPrefixIndex = path.join(repo, ".git", "..alt-index");
      await withSanitizedGitEnv(
        { GIT_INDEX_FILE: dotPrefixIndex },
        async () => {
          expect(await gitIndexOverrideFor(repo)).toEqual({
            GIT_INDEX_FILE: dotPrefixIndex,
          });
        }
      );

      const root: RepoRoot = {
        configFile: "ropes.toml",
        root: repo,
        startedIn: "",
        vcs: "git",
        vcsRoot: repo,
      };
      const selected = await selectChanges(root, "staged");
      expect(selected.ok).toBe(true);
      if (selected.ok) {
        expect(selected.value.present).toContain("staged-in-alt.txt");
      }

      const files = await filesUnder(root, "");
      expect(files).toContain("staged-in-alt.txt");

      const checked = await check({
        changes: "staged",
        cwd: repo,
        paths: [],
      });
      expect(checked.ok).toBe(true);
      if (checked.ok && checked.value.plan.selection.kind === "changes") {
        expect(checked.value.plan.selection.paths).toContain(
          "staged-in-alt.txt"
        );
      }
    }
  );
});

test("strips inherited foreign GIT_INDEX_FILE (including missing subdirectories) even when GIT_DIR is unset", async () => {
  const outer = await makeTempDir("ropes-foreign-index-outer-");
  const inner = path.join(outer, "nested", "inner");
  const prevCwd = process.cwd();

  await Bun.write(path.join(outer, "outer-only.txt"), "outer\n");
  await runTestGit(outer, "init", "-b", "main");
  await runTestGit(outer, "add", ".");
  await runTestGit(outer, "commit", "-m", "outer");

  await Bun.write(path.join(inner, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(inner, "inner-committed.txt"), "base\n");
  await runTestGit(inner, "init", "-b", "main");
  await runTestGit(inner, "add", ".");
  await runTestGit(inner, "commit", "-m", "inner");

  await Bun.write(path.join(inner, "inner-staged.txt"), "staged\n");
  await runTestGit(inner, "add", "inner-staged.txt");

  try {
    process.chdir(inner);
    for (const badIndex of [
      path.join(outer, ".git", "index"),
      path.join(outer, "missing", "sub", "idx"),
    ]) {
      await withSanitizedGitEnv({ GIT_INDEX_FILE: badIndex }, async () => {
        expect(await gitIndexOverrideFor(inner)).toBeUndefined();

        const root: RepoRoot = {
          configFile: "ropes.toml",
          root: inner,
          startedIn: "",
          vcs: "git",
          vcsRoot: inner,
        };
        const selected = await selectChanges(root, "staged");
        expect(selected.ok).toBe(true);
        if (selected.ok) {
          expect(selected.value.present).toEqual(["inner-staged.txt"]);
          expect(selected.value.selection.deleted).toBeUndefined();
        }

        const files = await filesUnder(root, "");
        expect(files).toContain("inner-staged.txt");
        expect(files).not.toContain("outer-only.txt");
      });
    }

    // Foreign nested repo index inside outer's missing subdir is stripped when targeting outer.
    await withSanitizedGitEnv(
      { GIT_INDEX_FILE: path.join(inner, "missing", "sub", "idx") },
      async () => {
        expect(await gitIndexOverrideFor(outer)).toBeUndefined();
      }
    );
  } finally {
    process.chdir(prevCwd);
  }
});
