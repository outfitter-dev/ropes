import {
  gitRun,
  nulEntries,
  resolveCommit,
  runNameStatus,
} from "./changes-git-parse.ts";
import type { DiffOutcome } from "./changes-git-parse.ts";

export type { DiffOutcome, DiffSpec } from "./changes-git-parse.ts";

const resolvePrBase = async (cwd: string): Promise<string | null> => {
  const sym = await gitRun(cwd, [
    "symbolic-ref",
    "--quiet",
    "refs/remotes/origin/HEAD",
  ]);
  const candidates = [
    ...(sym.ok && sym.stdout.trim() !== "" ? [sym.stdout.trim()] : []),
    "origin/main",
    "origin/master",
    "main",
    "master",
  ];
  const checks = await Promise.all(
    candidates.map(async (ref) => ({
      found: (await resolveCommit(cwd, ref)) !== null,
      ref,
    }))
  );
  return checks.find((entry) => entry.found)?.ref ?? null;
};

const untrackedFiles = async (
  cwd: string
): Promise<
  | { readonly ok: true; readonly files: string[] }
  | { readonly ok: false; readonly error: string }
> => {
  const listed = await gitRun(
    cwd,
    [
      "ls-files",
      "-z",
      "--others",
      "--exclude-standard",
      "--exclude=node_modules/",
      "--",
      ".",
    ],
    true
  );
  return listed.ok
    ? { files: nulEntries(listed.stdout), ok: true }
    : {
        error: "git ls-files failed while listing untracked files.",
        ok: false,
      };
};

export const diffUncommitted = async (cwd: string): Promise<DiffOutcome> => {
  const [head, untracked] = await Promise.all([
    resolveCommit(cwd, "HEAD"),
    untrackedFiles(cwd),
  ]);
  if (!untracked.ok) {
    return untracked;
  }
  if (head === null) {
    const cached = await gitRun(
      cwd,
      ["ls-files", "-z", "--cached", "--", "."],
      true
    );
    if (!cached.ok) {
      return {
        error: "git ls-files --cached failed while reading an unborn HEAD.",
        ok: false,
      };
    }
    const tracked = nulEntries(cached.stdout);
    return {
      ok: true,
      value: {
        changed: [...tracked, ...untracked.files],
        deleted: [],
        renamed: [],
      },
    };
  }
  const parsed = await runNameStatus(
    cwd,
    [head],
    "git diff failed while reading uncommitted changes.",
    true
  );
  if (!parsed.ok) {
    return parsed;
  }
  return {
    ok: true,
    value: {
      baseRevision: head,
      changed: [...parsed.value.changed, ...untracked.files],
      deleted: parsed.value.deleted,
      renamed: parsed.value.renamed,
    },
  };
};

export const diffStaged = async (cwd: string): Promise<DiffOutcome> => {
  const head = await resolveCommit(cwd, "HEAD");
  const parsed = await runNameStatus(
    cwd,
    ["--cached", ...(head === null ? [] : [head])],
    "git diff --cached failed while reading staged changes.",
    true
  );
  if (!parsed.ok) {
    return parsed;
  }
  return {
    ok: true,
    value: {
      ...(head === null ? {} : { baseRevision: head }),
      ...parsed.value,
      readsWorktreeBytes: true,
    },
  };
};

export const diffPr = async (cwd: string): Promise<DiffOutcome> => {
  const head = await resolveCommit(cwd, "HEAD");
  if (head === null) {
    return { error: "--changes=pr requires a commit at HEAD.", ok: false };
  }
  const baseRef = await resolvePrBase(cwd);
  if (baseRef === null) {
    return {
      error:
        "Could not find a trunk base branch for --changes=pr (checked origin/HEAD, origin/main, origin/master, main, master). Pass an explicit range such as --changes=<base>..HEAD.",
      ok: false,
    };
  }
  const mergeBase = await gitRun(cwd, ["merge-base", baseRef, head]);
  const baseSha = mergeBase.stdout.trim();
  if (!mergeBase.ok || baseSha === "") {
    return {
      error: `Could not compute merge-base between ${baseRef} and HEAD for --changes=pr.`,
      ok: false,
    };
  }
  const parsed = await runNameStatus(
    cwd,
    [baseSha, head],
    `git diff failed for --changes=pr against ${baseRef}.`
  );
  return parsed.ok
    ? { ok: true, value: { baseRevision: baseSha, ...parsed.value } }
    : parsed;
};

export const diffRange = async (
  cwd: string,
  selector: string
): Promise<DiffOutcome> => {
  const triple = selector.indexOf("...");
  const dots = triple === -1 ? selector.indexOf("..") : -1;
  let baseSha: string | null = null;
  let targetSha: string | null = null;
  if (triple !== -1) {
    const left = selector.slice(0, triple) || "HEAD";
    const right = selector.slice(triple + 3) || "HEAD";
    const [leftSha, rightSha] = await Promise.all([
      resolveCommit(cwd, left),
      resolveCommit(cwd, right),
    ]);
    if (leftSha === null || rightSha === null) {
      return {
        error: `Could not resolve revision range "${selector}".`,
        ok: false,
      };
    }
    const mb = await gitRun(cwd, ["merge-base", leftSha, rightSha]);
    baseSha = mb.ok ? mb.stdout.trim() : null;
    targetSha = rightSha;
  } else if (dots === -1) {
    baseSha = await resolveCommit(cwd, selector);
  } else {
    const left = selector.slice(0, dots) || "HEAD";
    const right = selector.slice(dots + 2) || "HEAD";
    [baseSha, targetSha] = await Promise.all([
      resolveCommit(cwd, left),
      resolveCommit(cwd, right),
    ]);
  }
  if (
    baseSha === null ||
    baseSha === "" ||
    (dots !== -1 && targetSha === null)
  ) {
    return {
      error: `Could not resolve revision "${selector}" for --changes.`,
      ok: false,
    };
  }
  const args = targetSha === null ? [baseSha] : [baseSha, targetSha];
  const parsed = await runNameStatus(
    cwd,
    args,
    `git diff failed for --changes=${selector}.`
  );
  return parsed.ok
    ? { ok: true, value: { baseRevision: baseSha, ...parsed.value } }
    : parsed;
};
