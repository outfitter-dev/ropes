import { afterEach, expect, test } from "bun:test";
import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { selectChanges } from "../src/commands/changes.ts";
import { gitIndexOverrideFor } from "../src/commands/git-index-env.ts";
import type { RepoRoot } from "../src/contracts/root.ts";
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

test("isolates GIT_INDEX_FILE across main checkout and linked worktrees even when GIT_DIR is unset", async () => {
  const base = await makeTempDir("ropes-wt-main-");
  const wt1 = path.join(path.dirname(base), `${path.basename(base)}-wt1`);
  const wt2 = path.join(path.dirname(base), `${path.basename(base)}-wt2`);
  cleanupDirs.push(wt1, wt2);

  await Bun.write(path.join(base, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(base, "base.txt"), "base\n");
  await runTestGit(base, "init", "-b", "main");
  await runTestGit(base, "add", ".");
  await runTestGit(base, "commit", "-m", "initial");

  await runTestGit(base, "worktree", "add", "-b", "wt1", wt1);
  await runTestGit(base, "worktree", "add", "-b", "wt2", wt2);

  const wt1GitDir = await realpath(
    path.resolve(wt1, await runTestGit(wt1, "rev-parse", "--git-dir"))
  );
  const wt2GitDir = await realpath(
    path.resolve(wt2, await runTestGit(wt2, "rev-parse", "--git-dir"))
  );

  // Stage wt2-only.txt in wt2 and build an alternate index inside wt1's own gitdir.
  await Bun.write(path.join(wt2, "wt2-staged.txt"), "wt2\n");
  await runTestGit(wt2, "add", "wt2-staged.txt");

  const wt1AltIndex = path.join(wt1GitDir, "next-index");
  await copyFile(path.join(wt1GitDir, "index"), wt1AltIndex);
  await Bun.write(path.join(wt1, "wt1-alt.txt"), "wt1-alt\n");
  const addAlt = Bun.spawnSync(["git", "-C", wt1, "add", "--", "wt1-alt.txt"], {
    env: testGitEnv({ GIT_INDEX_FILE: wt1AltIndex }),
  });
  expect(addAlt.exitCode).toBe(0);

  // 1. wt1 preserves its own alternate index when GIT_DIR is unset or matches wt1.
  for (const gitDir of [undefined, wt1GitDir]) {
    await withSanitizedGitEnv(
      { GIT_DIR: gitDir, GIT_INDEX_FILE: wt1AltIndex },
      async () => {
        expect(await gitIndexOverrideFor(wt1)).toEqual({
          GIT_INDEX_FILE: wt1AltIndex,
        });
        const root: RepoRoot = {
          configFile: "ropes.toml",
          root: wt1,
          startedIn: "",
          vcs: "git-linked",
          vcsRoot: wt1,
        };
        const selected = await selectChanges(root, "staged");
        expect(selected.ok).toBe(true);
        if (selected.ok) {
          expect(selected.value.present).toEqual(["wt1-alt.txt"]);
        }
      }
    );
  }

  // 2. wt1 strips main/sibling indexes and missing sibling worktree paths (GIT_DIR unset or set).
  const mainGitDir = path.join(base, ".git");
  for (const env of [
    { GIT_INDEX_FILE: path.join(mainGitDir, "index") },
    { GIT_DIR: wt1GitDir, GIT_INDEX_FILE: path.join(mainGitDir, "index") },
    { GIT_DIR: mainGitDir, GIT_INDEX_FILE: path.join(mainGitDir, "index") },
    { GIT_INDEX_FILE: path.join(wt2GitDir, "index") },
    { GIT_DIR: wt2GitDir, GIT_INDEX_FILE: path.join(wt2GitDir, "index") },
    { GIT_INDEX_FILE: path.join(wt2, "missing", "sub", "idx") },
  ]) {
    await withSanitizedGitEnv(env, async () => {
      expect(await gitIndexOverrideFor(wt1)).toBeUndefined();
    });
  }

  // 3. Main checkout strips sibling wt2's index (whether GIT_DIR is unset, main, or wt2).
  for (const gitDir of [undefined, mainGitDir, wt2GitDir]) {
    await withSanitizedGitEnv(
      { GIT_DIR: gitDir, GIT_INDEX_FILE: path.join(wt2GitDir, "index") },
      async () => {
        expect(await gitIndexOverrideFor(base)).toBeUndefined();
        const mainRoot: RepoRoot = {
          configFile: "ropes.toml",
          root: base,
          startedIn: "",
          vcs: "git",
          vcsRoot: base,
        };
        const selected = await selectChanges(mainRoot, "staged");
        expect(selected.ok).toBe(true);
        if (selected.ok) {
          expect(selected.value.present).toEqual([]);
        }
      }
    );
  }
});

test("handles relative, non-.git external, and symlinked multi-segment GIT_INDEX_FILE paths", async () => {
  const outer = await makeTempDir("ropes-rel-outer-");
  const inner = await makeTempDir("ropes-rel-inner-");
  const symRoot = await mkdtemp(path.join(tmpdir(), "ropes-sym-root-"));
  cleanupDirs.push(symRoot);
  const prevCwd = process.cwd();

  await Bun.write(path.join(outer, "custom-index"), "");
  await runTestGit(outer, "init", "-b", "main");
  await Bun.write(path.join(inner, "ropes.toml"), "pilot = 0\n");
  await mkdir(path.join(inner, "packages", "sub"), { recursive: true });
  await runTestGit(inner, "init", "-b", "main");
  await runTestGit(inner, "add", ".");
  await runTestGit(inner, "commit", "-m", "init");

  const symInner = path.join(symRoot, "repo");
  const symSub = path.join(symRoot, "sub-link");
  const symOuter = path.join(symRoot, "outer-link");
  await symlink(inner, symInner);
  await symlink(path.join(inner, "packages", "sub"), symSub);
  await symlink(outer, symOuter);

  try {
    // Foreign caller with relative or foreign-repo external index -> stripped.
    process.chdir(outer);
    await withSanitizedGitEnv({ GIT_INDEX_FILE: "custom-index" }, async () => {
      expect(await gitIndexOverrideFor(inner)).toBeUndefined();
    });
    const externalTmp = path.join(path.dirname(outer), `ext-idx-${Date.now()}`);
    await withSanitizedGitEnv({ GIT_INDEX_FILE: externalTmp }, async () => {
      expect(await gitIndexOverrideFor(inner)).toBeUndefined();
    });

    // Foreign external index path inside outer worktree even when caller is in inner -> stripped.
    process.chdir(inner);
    await withSanitizedGitEnv(
      { GIT_INDEX_FILE: path.join(outer, "custom-index") },
      async () => {
        expect(await gitIndexOverrideFor(inner)).toBeUndefined();
      }
    );

    // Same-repo relative GIT_INDEX_FILE preserved across root and subpackage targets.
    await withSanitizedGitEnv(
      { GIT_INDEX_FILE: ".git/rel-index" },
      async () => {
        expect(
          await gitIndexOverrideFor(path.join(inner, "packages", "sub"))
        ).toEqual({
          GIT_INDEX_FILE: path.join(inner, ".git", "rel-index"),
        });
      }
    );

    // Symlinked subdir target + GIT_COMMON_DIR + multi-segment missing index leaf resolves cleanly.
    await withSanitizedGitEnv(
      {
        GIT_COMMON_DIR: path.join(inner, ".git"),
        GIT_INDEX_FILE: path.join(symInner, ".git", "a", "b", "c", "idx"),
      },
      async () => {
        expect(await gitIndexOverrideFor(symSub)).toEqual({
          GIT_INDEX_FILE: path.join(inner, ".git", "a", "b", "c", "idx"),
        });
      }
    );
    await withSanitizedGitEnv(
      { GIT_INDEX_FILE: path.join(symOuter, "missing", "sub", "idx") },
      async () => {
        expect(await gitIndexOverrideFor(symSub)).toBeUndefined();
      }
    );
  } finally {
    process.chdir(prevCwd);
  }
});
