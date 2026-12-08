import type { RenameEntry } from "../contracts/plan.ts";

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

const gitRun = async (
  cwd: string,
  args: readonly string[]
): Promise<{ readonly ok: boolean; readonly stdout: string }> => {
  try {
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

const nulEntries = (raw: string): string[] =>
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

const resolveCommit = async (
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
  const listed = await gitRun(cwd, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
    "--exclude=node_modules/",
    "--",
    ".",
  ]);
  return listed.ok
    ? { files: nulEntries(listed.stdout), ok: true }
    : {
        error: "git ls-files failed while listing untracked files.",
        ok: false,
      };
};

const runNameStatus = async (
  cwd: string,
  args: readonly string[],
  errorMessage: string
): Promise<
  | { readonly ok: true; readonly value: ReturnType<typeof parseNameStatus> }
  | { readonly ok: false; readonly error: string }
> => {
  const diff = await gitRun(cwd, [
    "diff",
    "--name-status",
    "-z",
    "-M",
    "--relative",
    ...args,
    "--",
    ".",
  ]);
  return diff.ok
    ? { ok: true, value: parseNameStatus(diff.stdout) }
    : { error: errorMessage, ok: false };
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
    const cached = await gitRun(cwd, ["ls-files", "-z", "--cached", "--", "."]);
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
    "git diff failed while reading uncommitted changes."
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
    "git diff --cached failed while reading staged changes."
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
