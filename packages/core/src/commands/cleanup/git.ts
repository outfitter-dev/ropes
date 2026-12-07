import { mkdir } from "node:fs/promises";
import { devNull } from "node:os";
import path from "node:path";

import { CommitSchema } from "../../contracts/cleanup.ts";

const gitWith = async (
  cwd: string,
  args: readonly string[],
  stdin?: string
): Promise<Uint8Array> => {
  const child = Bun.spawn(
    [
      "git",
      "--no-replace-objects",
      "--no-pager",
      "-c",
      "core.fsmonitor=false",
      "-C",
      cwd,
      ...args,
    ],
    {
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !name.startsWith("GIT_")
          )
        ),
        GIT_ATTR_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull,
        GIT_CONFIG_NOSYSTEM: "1",
      },
      stderr: "pipe",
      stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
      stdout: "pipe",
    }
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).bytes(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`Cannot read immutable Git input: ${stderr.trim()}`);
  }
  return stdout;
};

export const gitBytes = (cwd: string, ...args: string[]): Promise<Uint8Array> =>
  gitWith(cwd, args);

export const gitText = async (
  cwd: string,
  ...args: string[]
): Promise<string> =>
  new TextDecoder("utf-8", { fatal: true }).decode(
    await gitBytes(cwd, ...args)
  );

export const exactCommit = async (
  cwd: string,
  commit: string
): Promise<string> => {
  CommitSchema.parse(commit);
  const text = await gitText(
    cwd,
    "rev-parse",
    "--verify",
    `${commit}^{commit}`
  );
  const resolved = text.trim();
  if (resolved !== commit) {
    throw new Error("Supply the full immutable commit id.");
  }
  return resolved;
};

export const ancestor = async (
  cwd: string,
  before: string,
  after: string
): Promise<void> => {
  try {
    await gitText(cwd, "merge-base", "--is-ancestor", before, after);
  } catch {
    throw new Error(
      `The required ancestor ${before} is not available in ${after}'s history.`
    );
  }
};

export interface Entry {
  readonly file: string;
  readonly object: string;
}

export const treeEntries = async (
  cwd: string,
  commit: string
): Promise<Entry[]> => {
  const text = await gitText(cwd, "ls-tree", "--full-tree", "-r", "-z", commit);
  const seen = new Set<string>();
  return text
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf("\t");
      const [mode, kind, object] = entry.slice(0, tab).split(" ");
      const file = entry.slice(tab + 1);
      if (
        tab === -1 ||
        file.includes("\\") ||
        seen.has(file.toLowerCase()) ||
        kind !== "blob" ||
        !["100644", "100755"].includes(mode ?? "") ||
        object === undefined ||
        file
          .split("/")
          .some((part) =>
            ["..", ".git", ".jj", "node_modules"].includes(part.toLowerCase())
          ) ||
        path.isAbsolute(file)
      ) {
        throw new Error(
          `Unsupported snapshot entry ${file}. Cleanup comparisons require ordinary tracked files.`
        );
      }
      seen.add(file.toLowerCase());
      return { file, object };
    });
};

/** Materialize only immutable blobs. Hooks, filters, links and submodules never run. */
export const materialize = async (
  cwd: string,
  entries: readonly Entry[],
  destination: string
): Promise<void> => {
  await mkdir(path.join(destination, ".git"), { recursive: true });
  let next = 0;
  const copyNext = async () => {
    /* eslint-disable no-await-in-loop -- each bounded worker reads one file at a time */
    for (;;) {
      const entry = entries[next];
      next += 1;
      if (entry === undefined) {
        return;
      }
      const target = path.join(destination, entry.file);
      await mkdir(path.dirname(target), { recursive: true });
      await Bun.write(
        target,
        await gitBytes(cwd, "cat-file", "blob", entry.object)
      );
    }
    /* eslint-enable no-await-in-loop */
  };
  const copied = await Promise.allSettled(
    Array.from({ length: Math.min(8, entries.length) }, copyNext)
  );
  const failure = copied.find((entry) => entry.status === "rejected");
  if (failure?.status === "rejected") {
    throw failure.reason;
  }
};

const ATTRIBUTE = "linguist-generated";

/**
 * The files a commit's own `.gitattributes` mark as generated. The marks are
 * read from the commit, never from the working tree, and no attributes file
 * of the user or the system is read. When git cannot answer, for example
 * because it is too old to read attributes from a commit, none counts.
 */
export const generatedAt = async (
  cwd: string,
  commit: string,
  entries: readonly Entry[]
): Promise<ReadonlySet<string>> => {
  try {
    const top = await gitText(cwd, "rev-parse", "--show-toplevel");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const fields = decoder
      .decode(
        await gitWith(
          top.trim(),
          [
            "-c",
            `core.attributesFile=${devNull}`,
            "check-attr",
            `--source=${commit}`,
            "-z",
            "--stdin",
            ATTRIBUTE,
          ],
          entries.map(({ file }) => `${file}\0`).join("")
        )
      )
      .split("\0");
    const marked = new Set<string>();
    // One record a file: its path, the attribute, then the value.
    for (let at = 0; at + 2 < fields.length; at += 3) {
      const [file, , value] = fields.slice(at, at + 3);
      if (file !== undefined && (value === "set" || value === "true")) {
        marked.add(file);
      }
    }
    return marked;
  } catch {
    return new Set();
  }
};
