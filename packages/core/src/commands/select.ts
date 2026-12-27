import { stat } from "node:fs/promises";
import path from "node:path";

import { toRootRelative } from "../config/root.ts";
import type { Selection } from "../contracts/plan.ts";
import type { RepoRoot } from "../contracts/root.ts";
import { describeRootError } from "./errors.ts";
import { filesUnder } from "./files.ts";

export interface Selected {
  /** What the caller asked for. */
  readonly selection: Selection;
  /** Files named one by one. They stay in the plan whatever the config says. */
  readonly named: readonly string[];
  /** Files found by expanding a directory or the whole workspace. */
  readonly found: readonly string[];
}

export type SelectResult =
  | { readonly ok: true; readonly value: Selected }
  | { readonly ok: false; readonly error: string };

/** Files an adapter owns, which selection treats apart from the others. */
interface OwnedNames {
  /** Planned under their own name too when they are links, as the engine knows them. */
  readonly byName: readonly string[];
  /** May be named before they exist, because an adapter writes them. */
  readonly kept: readonly string[];
}

type Expanded =
  | {
      readonly kind: "file" | "dir";
      readonly path: string;
      readonly files: string[];
    }
  | { readonly kind: "error"; readonly error: string };

/** The name a caller typed, with only the folders above it resolved. */
const typedName = async (
  root: RepoRoot,
  cwd: string,
  selected: string
): Promise<string | undefined> => {
  const typed = path.resolve(cwd, selected);
  const folder = await toRootRelative(root.root, cwd, path.dirname(typed));
  return folder.ok
    ? path.posix.join(folder.value, path.basename(typed))
    : undefined;
};

const expand = async (
  root: RepoRoot,
  cwd: string,
  selected: string,
  { byName, kept }: OwnedNames
): Promise<Expanded> => {
  const relative = await toRootRelative(root.root, cwd, selected);
  if (!relative.ok) {
    return { error: describeRootError(relative.error), kind: "error" };
  }
  try {
    const stats = await stat(path.join(root.root, relative.value));
    const typed = await typedName(root, cwd, selected);
    if (stats.isDirectory()) {
      const files = await filesUnder(root, relative.value);
      return { files, kind: "dir", path: relative.value };
    }
    // The link is for the engine that starts from it, and its target for the rest.
    const links = byName.filter(
      (name) => name === typed && name !== relative.value
    );
    return {
      files: [...links, relative.value],
      kind: "file",
      path: relative.value,
    };
  } catch {
    // A file an adapter keeps can be named before it exists: writing it is
    // what the caller is asking for.
    return kept.includes(relative.value)
      ? { files: [relative.value], kind: "file", path: relative.value }
      : { error: `${selected} does not exist.`, kind: "error" };
  }
};

/**
 * Turns the paths a caller typed into root-relative files. No paths means the
 * whole workspace. A directory means the files under it. A path that does not
 * exist or sits outside the root is an error, never a silent skip. The one
 * exception is a file an adapter owns: see {@link OwnedNames}.
 */
export const select = async (
  root: RepoRoot,
  cwd: string,
  paths: readonly string[],
  owned: OwnedNames
): Promise<SelectResult> => {
  if (paths.length === 0) {
    return {
      ok: true,
      value: {
        found: await filesUnder(root, ""),
        named: [],
        selection: { kind: "workspace" },
      },
    };
  }
  const expanded = await Promise.all(
    paths.map((selected) => expand(root, cwd, selected, owned))
  );
  const failed = expanded.find((entry) => entry.kind === "error");
  if (failed?.kind === "error") {
    return { error: failed.error, ok: false };
  }
  const good = expanded.flatMap((entry) =>
    entry.kind === "error" ? [] : [entry]
  );
  // Selecting the root itself is selecting the workspace.
  const wholeRoot = good.some((entry) => entry.path === "");
  return {
    ok: true,
    value: {
      found: good.flatMap((entry) => (entry.kind === "dir" ? entry.files : [])),
      named: good.flatMap((entry) =>
        entry.kind === "file" ? entry.files : []
      ),
      selection: wholeRoot
        ? { kind: "workspace" }
        : { kind: "paths", paths: good.map((entry) => entry.path) },
    },
  };
};
