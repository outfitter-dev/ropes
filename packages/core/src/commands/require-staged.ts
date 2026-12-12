import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import type { RepoRoot } from "../contracts/root.ts";
import { gitRun, nulEntries } from "./changes-git-parse.ts";
import { diffStaged } from "./changes-git.ts";
import { gitOwns } from "./files.ts";

// A clean Git diff can hide filtered or assume-unchanged content. Compare
// literal bytes because the engines read the working file without filters.
const matchesBlob = async (file: string, oid: string): Promise<boolean> => {
  try {
    const info = await lstat(file);
    if (!info.isFile() || (await realpath(file)) !== file) {
      return false;
    }
    const bytes = await readFile(file);
    return (
      createHash(oid.length === 64 ? "sha256" : "sha1")
        .update(`blob ${bytes.length}\0`)
        .update(bytes)
        .digest("hex") === oid
    );
  } catch {
    return false;
  }
};

export const stagedProblem = async (
  root: RepoRoot,
  named?: readonly string[]
): Promise<string | undefined> => {
  if (!(await gitOwns(root.root, root.vcsRoot))) {
    return "--require-staged needs a Git checkout.";
  }
  const staged = await diffStaged(root.root);
  if (!staged.ok) {
    return staged.error;
  }
  const changed = new Set(staged.value.changed);
  const files = named ?? [...changed];
  if (files.length === 0) {
    return undefined;
  }
  const entries = await gitRun(
    root.root,
    ["ls-files", "--stage", "-z", "--", ...files],
    true
  );
  if (!entries.ok) {
    return "Could not read the staged entries.";
  }
  const blobs = new Map<string, string>();
  for (const entry of nulEntries(entries.stdout)) {
    const tab = entry.indexOf("\t");
    const [mode, oid, stage] = entry.slice(0, tab).split(" ");
    if (
      (mode === "100644" || mode === "100755") &&
      oid !== undefined &&
      stage === "0"
    ) {
      blobs.set(entry.slice(tab + 1), oid);
    }
  }
  for (const file of files) {
    const oid = blobs.get(file);
    if (
      !changed.has(file) ||
      oid === undefined ||
      !(await matchesBlob(path.join(root.root, file), oid))
    ) {
      return `Cannot verify staged file ${file}. Stage the intended contents or set aside unstaged edits before retrying.`;
    }
  }
  return undefined;
};
