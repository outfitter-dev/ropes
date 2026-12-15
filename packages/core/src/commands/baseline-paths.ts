import { lstat } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { RopesConfig } from "../contracts/config.ts";
import { gitSafeEnv } from "./git-env.ts";
import { gitIndexOverrideFor } from "./git-index-env.ts";
import { protectedWriteAt } from "./protected-config.ts";
import { outside } from "./relocate.ts";

/** A directory or dangling link at the record path holds no findings. */
export const strayBaseline = async (
  root: string
): Promise<string | undefined> => {
  const found = await lstat(path.join(root, BASELINE_FILE)).catch(() => null);
  if (found === null || found.isFile()) {
    return undefined;
  }
  if (await Bun.file(path.join(root, BASELINE_FILE)).exists()) {
    return undefined;
  }
  return `${BASELINE_FILE} is ${found.isSymbolicLink() ? "a link that leads to no file" : "not a file"}, so no record is read.`;
};

/** Why Ropes must not write the record at its path, if anything says so. */
export const blocked = async (
  root: string,
  target: string,
  config: RopesConfig
): Promise<string | undefined> => {
  const beyond = await outside(root, [{ path: BASELINE_FILE }]);
  if (beyond !== undefined) {
    return `${beyond} leads outside the repository, so Ropes will not write it.`;
  }
  const delegated = await protectedWriteAt(root, config, [BASELINE_FILE]);
  if (delegated !== undefined) {
    return delegated;
  }
  const found = await lstat(target).catch(() => null);
  if (found === null || found.isFile()) {
    return undefined;
  }
  return `${BASELINE_FILE} is ${found.isSymbolicLink() ? "a link" : "not a file"}, so Ropes will not write it.`;
};

/**
 * Recorded files git keeps out of the working tree on purpose, as a sparse
 * checkout does. They are tracked and only absent here, so nothing in this
 * checkout says a finding in one was fixed or that the file was removed.
 * When git cannot answer, none is held.
 */
export const heldFrom = async (
  root: string,
  recorded: Iterable<string>
): Promise<ReadonlySet<string>> => {
  const files = [...recorded];
  if (files.length === 0) {
    return new Set();
  }
  try {
    const indexOverride = await gitIndexOverrideFor(root);
    const child = Bun.spawn(["git", "-C", root, "ls-files", "-t", "-z"], {
      env: gitSafeEnv(indexOverride),
      stderr: "ignore",
      stdout: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    if (exitCode !== 0) {
      return new Set();
    }
    // `S` marks an entry git skips. One that is there all the same is an
    // ordinary file, and is checked like any other.
    const skipped = new Set(
      stdout
        .split("\0")
        .filter((line) => line.startsWith("S "))
        .map((line) => line.slice(2))
    );
    const marked = files.filter((file) => skipped.has(file));
    const there = await Promise.all(
      marked.map((file) => Bun.file(path.join(root, file)).exists())
    );
    return new Set(marked.filter((_, index) => there[index] !== true));
  } catch {
    return new Set();
  }
};

/**
 * Recorded files the plan leaves alone and that are no longer there. A file
 * in `held` is absent on purpose, and is not one of them.
 */
export const goneFrom = async (
  root: string,
  recorded: Iterable<string>,
  planned: ReadonlySet<string>,
  held: ReadonlySet<string> = new Set()
): Promise<string[]> => {
  const unplanned = [...recorded].filter(
    (file) => !planned.has(file) && !held.has(file)
  );
  const there = await Promise.all(
    unplanned.map((file) => Bun.file(path.join(root, file)).exists())
  );
  return unplanned.filter((_, index) => there[index] !== true);
};

/** Recorded files that are gone, and those only held back. */
export const absentFrom = async (
  root: string,
  recorded: readonly string[],
  planned: ReadonlySet<string>
): Promise<{ dropped: string[]; held: ReadonlySet<string> }> => {
  const held = await heldFrom(root, recorded);
  return { dropped: await goneFrom(root, recorded, planned, held), held };
};
