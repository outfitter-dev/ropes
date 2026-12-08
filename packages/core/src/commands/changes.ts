import { stat } from "node:fs/promises";
import path from "node:path";

import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { Selection } from "../contracts/plan.ts";
import type { RepoRoot } from "../contracts/root.ts";
import {
  diffPr,
  diffRange,
  diffStaged,
  diffUncommitted,
} from "./changes-git.ts";
import type { DiffOutcome } from "./changes-git.ts";
import { gitOwns } from "./files.ts";

export type ChangesSelection = Extract<Selection, { readonly kind: "changes" }>;

export interface SelectedChanges {
  /** Present changed paths on disk. */
  readonly present: readonly string[];
  /** All touched paths (present, deleted, and rename endpoints) for program expansion. */
  readonly touched: readonly string[];
  readonly selection: ChangesSelection;
}

export type ChangesResult =
  | { readonly ok: true; readonly value: SelectedChanges }
  | { readonly ok: false; readonly error: string };

const isRegularFile = async (root: string, rel: string): Promise<boolean> => {
  try {
    const info = await stat(path.join(root, rel));
    return info.isFile();
  } catch {
    return false;
  }
};

const runSelector = (cwd: string, selector: string): Promise<DiffOutcome> => {
  if (selector === "uncommitted") {
    return diffUncommitted(cwd);
  }
  if (selector === "staged") {
    return diffStaged(cwd);
  }
  if (selector === "pr") {
    return diffPr(cwd);
  }
  return diffRange(cwd, selector);
};

/** Resolves a Git-native `--changes` selector into present, deleted, and renamed files. */
export const selectChanges = async (
  root: RepoRoot,
  rawSelector: string
): Promise<ChangesResult> => {
  const selector = rawSelector.trim();
  if (selector === "" || selector.startsWith("-")) {
    return {
      error: `--changes expects uncommitted, staged, pr, or a Git revision range, not "${rawSelector}".`,
      ok: false,
    };
  }
  if (!(await gitOwns(root.root, root.vcsRoot))) {
    return {
      error:
        "--changes requires a Git repository (non-Git or pure jj workspaces are not supported).",
      ok: false,
    };
  }
  const outcome = await runSelector(root.root, selector);
  if (!outcome.ok) {
    return outcome;
  }
  const uniqueChanged = [...new Set(outcome.value.changed)].toSorted();
  const exists = await Promise.all(
    uniqueChanged.map((file) => isRegularFile(root.root, file))
  );
  const present = uniqueChanged.filter((_, index) => exists[index] === true);
  const missingOnDisk = uniqueChanged.filter(
    (_, index) => exists[index] !== true
  );
  const deleted = [...new Set(outcome.value.deleted)].toSorted();
  const renamed = [...outcome.value.renamed].toSorted((a, b) =>
    a.to.localeCompare(b.to)
  );
  const touched = [
    ...new Set([
      ...present,
      ...missingOnDisk,
      ...deleted,
      ...renamed.flatMap((entry) => [entry.from, entry.to]),
    ]),
  ].toSorted();
  const empty =
    present.length === 0 &&
    missingOnDisk.length === 0 &&
    deleted.length === 0 &&
    renamed.length === 0;
  const selection: ChangesSelection = {
    ...(outcome.value.baseRevision === undefined
      ? {}
      : { baseRevision: outcome.value.baseRevision }),
    ...(deleted.length === 0 ? {} : { deleted }),
    ...(empty ? { empty: true } : {}),
    kind: "changes",
    paths: present,
    ...(outcome.value.readsWorktreeBytes === true
      ? { readsWorktreeBytes: true }
      : {}),
    ...(renamed.length === 0 ? {} : { renamed }),
    selector,
  };
  return { ok: true, value: { present, selection, touched } };
};

const WORKSPACE_CONFIG_FILES = new Set([
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "package.json",
  "pnpm-lock.yaml",
  "pyproject.toml",
  "ropes.toml",
  "yarn.lock",
]);

const isWorkspaceConfig = (file: string): boolean => {
  const base = file.slice(file.lastIndexOf("/") + 1);
  return WORKSPACE_CONFIG_FILES.has(base);
};

const matchesProgramInput = (
  file: string,
  inputs: readonly string[] | undefined
): boolean => {
  if (inputs === undefined || inputs.length === 0) {
    return false;
  }
  const base = file.slice(file.lastIndexOf("/") + 1);
  return inputs.some((pattern) => {
    if (pattern === "*") {
      return true;
    }
    if (!pattern.includes("*")) {
      return file === pattern || base === pattern;
    }
    const escaped = pattern
      .replaceAll(/[.+?^${}()|[\]\\]/gu, "\\$&")
      .replaceAll("*", "[^/]+");
    const regex = new RegExp(`^${escaped}$`, "u");
    return regex.test(base) || regex.test(file);
  });
};

const extensionOf = (file: string): string => {
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot);
};

/** Program-scope adapters that must expand to workspace scope for the touched diff. */
export const affectedProgramAdapters = (
  descriptors: readonly AdapterDescriptor[],
  touched: readonly string[]
): ReadonlySet<string> => {
  if (touched.length === 0) {
    return new Set();
  }
  return new Set(
    descriptors
      .filter(
        (descriptor) =>
          descriptor.diffScope === "program" &&
          touched.some(
            (file) =>
              descriptor.extensions.includes("*") ||
              descriptor.extensions.includes(extensionOf(file)) ||
              descriptor.owns?.includes(file) === true ||
              descriptor.beside?.includes(file) === true ||
              matchesProgramInput(file, descriptor.programInputs) ||
              isWorkspaceConfig(file)
          )
      )
      .map((descriptor) => descriptor.id)
  );
};
