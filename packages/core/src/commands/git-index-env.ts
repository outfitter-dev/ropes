import { realpath, stat } from "node:fs/promises";
import path from "node:path";

import { gitSafeEnv } from "./git-env.ts";

const FOREIGN_INDEX_DISQUALIFIERS = [
  "GIT_NAMESPACE",
  "GIT_SUPER_PREFIX",
  "GIT_QUARANTINE_PATH",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
] as const;

interface TargetRepoPaths {
  readonly commonDir: string;
  readonly gitDir: string;
  readonly topLevel: string;
}

const isInsidePath = (candidate: string, parent: string): boolean => {
  const rel = path.relative(parent, candidate);
  return (
    rel === "" ||
    (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel))
  );
};

const nearestExistingDir = async (dir: string): Promise<string | null> => {
  const info = await stat(dir).catch(() => null);
  if (info?.isDirectory() === true) {
    return dir;
  }
  const parent = path.dirname(dir);
  return parent === dir ? null : await nearestExistingDir(parent);
};

const realpathOrResolve = async (target: string): Promise<string> => {
  const resolved = path.resolve(target);
  const resolveUp = async (
    cursor: string,
    tail: readonly string[]
  ): Promise<string> => {
    try {
      const base = await realpath(cursor);
      return tail.length === 0 ? base : path.join(base, ...tail.toReversed());
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return resolved;
      }
      return await resolveUp(parent, [...tail, path.basename(cursor)]);
    }
  };
  return await resolveUp(resolved, []);
};

const isGitDirectory = async (dir: string): Promise<boolean> => {
  if (path.basename(dir) === ".git") {
    return true;
  }
  const [head, objects, commondir] = await Promise.all([
    stat(path.join(dir, "HEAD")).catch(() => null),
    stat(path.join(dir, "objects")).catch(() => null),
    stat(path.join(dir, "commondir")).catch(() => null),
  ]);
  return (
    (head?.isFile() ?? false) &&
    ((objects?.isDirectory() ?? false) || (commondir?.isFile() ?? false))
  );
};

const indexLivesInForeignGitDir = async (
  resolvedIndex: string,
  targetGitDir: string
): Promise<boolean> => {
  const ancestors: string[] = [];
  let cursor = path.dirname(resolvedIndex);
  for (;;) {
    ancestors.push(cursor);
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      break;
    }
    cursor = parent;
  }
  const checks = await Promise.all(
    ancestors.map(async (dir) => ({
      dir,
      isGit: dir !== targetGitDir && (await isGitDirectory(dir)),
    }))
  );
  for (const item of checks) {
    if (item.dir === targetGitDir) {
      return false;
    }
    if (item.isGit) {
      return true;
    }
  }
  return false;
};

const resolveTargetRepoPaths = async (
  cwd: string
): Promise<TargetRepoPaths | null> => {
  try {
    const resolvedCwd = await realpathOrResolve(cwd);
    const child = Bun.spawn(
      [
        "git",
        "-C",
        resolvedCwd,
        "rev-parse",
        "--show-toplevel",
        "--git-dir",
        "--git-common-dir",
      ],
      { env: gitSafeEnv(), stderr: "ignore", stdout: "pipe" }
    );
    const [stdout, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    if (exitCode !== 0) {
      return null;
    }
    const lines = stdout
      .trim()
      .split(/\r?\n/u)
      .filter((line) => line !== "");
    if (lines.length < 3) {
      return null;
    }
    const [topRaw = "", gitDirRaw = "", commonDirRaw = ""] = lines;
    const [topLevel, gitDir, commonDir] = await Promise.all([
      realpathOrResolve(topRaw),
      realpathOrResolve(path.resolve(resolvedCwd, gitDirRaw)),
      realpathOrResolve(path.resolve(resolvedCwd, commonDirRaw)),
    ]);
    return { commonDir, gitDir, topLevel };
  } catch {
    return null;
  }
};

const envPathMatches = async (
  callerCwd: string,
  envKey: string,
  expected: string,
  allowInside = false
): Promise<boolean> => {
  const raw = process.env[envKey];
  if (raw === undefined || raw === "") {
    return true;
  }
  const resolved = await realpathOrResolve(path.resolve(callerCwd, raw));
  return allowInside ? isInsidePath(resolved, expected) : resolved === expected;
};

const inheritedRepoMatches = async (
  callerCwd: string,
  target: TargetRepoPaths
): Promise<boolean> => {
  const checks = await Promise.all([
    envPathMatches(callerCwd, "GIT_WORK_TREE", target.topLevel),
    envPathMatches(callerCwd, "GIT_DIR", target.gitDir),
    envPathMatches(callerCwd, "GIT_COMMON_DIR", target.commonDir),
    envPathMatches(callerCwd, "GIT_OBJECT_DIRECTORY", target.commonDir, true),
  ]);
  return checks.every(Boolean);
};

const hasInheritedWorktreeOrGitDir = (): boolean => {
  const gitDir = process.env.GIT_DIR;
  const workTree = process.env.GIT_WORK_TREE;
  return (
    (gitDir !== undefined && gitDir !== "") ||
    (workTree !== undefined && workTree !== "")
  );
};

/**
 * Returns `{ GIT_INDEX_FILE }` when an inherited `GIT_INDEX_FILE` validly
 * targets `cwd`'s own repository/worktree (such as `git commit --only` / `-a`
 * hooks), or `undefined` when it is absent or belongs to a foreign repository.
 */
export const gitIndexOverrideFor = async (
  cwd: string
): Promise<Readonly<Record<string, string | undefined>> | undefined> => {
  const rawIndex = process.env.GIT_INDEX_FILE;
  if (rawIndex === undefined || rawIndex === "") {
    return undefined;
  }
  const disqualified = FOREIGN_INDEX_DISQUALIFIERS.some((name) => {
    const value = process.env[name];
    return value !== undefined && value !== "";
  });
  if (disqualified) {
    return undefined;
  }
  const target = await resolveTargetRepoPaths(cwd);
  if (target === null) {
    return undefined;
  }
  const callerCwd = await realpathOrResolve(process.cwd());
  if (!(await inheritedRepoMatches(callerCwd, target))) {
    return undefined;
  }
  if (
    !path.isAbsolute(rawIndex) &&
    !hasInheritedWorktreeOrGitDir() &&
    !isInsidePath(callerCwd, target.topLevel)
  ) {
    return undefined;
  }

  const resolvedIndex = await realpathOrResolve(
    path.isAbsolute(rawIndex) ? rawIndex : path.resolve(callerCwd, rawIndex)
  );
  if (await indexLivesInForeignGitDir(resolvedIndex, target.gitDir)) {
    return undefined;
  }
  if (!isInsidePath(resolvedIndex, target.gitDir)) {
    const indexAnchor = await nearestExistingDir(path.dirname(resolvedIndex));
    const [callerRepo, indexParentRepo] = await Promise.all([
      resolveTargetRepoPaths(callerCwd),
      indexAnchor === null
        ? Promise.resolve(null)
        : resolveTargetRepoPaths(indexAnchor),
    ]);
    if (
      (callerRepo !== null && callerRepo.gitDir !== target.gitDir) ||
      (indexParentRepo !== null && indexParentRepo.gitDir !== target.gitDir)
    ) {
      return undefined;
    }
  }
  return { GIT_INDEX_FILE: resolvedIndex };
};
