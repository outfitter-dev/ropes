import path from "node:path";

import { YAML } from "bun";

import type { FoundRules } from "../found.ts";

/** The names the engine finds its project config by, in its order. */
const NAMES = ["sgconfig.yml", "sgconfig.yaml"];
const KEY = "ruleDirs";

export type Project =
  | { readonly ok: true; readonly found?: FoundRules }
  | { readonly ok: false; readonly message: string };

const isOutside = (folder: string): boolean =>
  /^[\\/]/u.test(folder) ||
  /^[A-Za-z]:/u.test(folder) ||
  folder.split(/[\\/]/u).includes("..");

/** The folder as the root sees it: `./rules/` is `rules`. */
export const tidy = (folder: string): string =>
  path.posix.normalize(folder.replaceAll("\\", "/")).replace(/\/$/u, "") || ".";

const foldersIn = (parsed: unknown, key: string): readonly unknown[] | null => {
  // An empty file, or one with comments only, names no folders.
  if (parsed === null || parsed === undefined) {
    return [];
  }
  if (typeof parsed !== "object") {
    return null;
  }
  const value: unknown = Object.entries(parsed).find(
    ([name]) => name === key
  )?.[1];
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : null;
};

const projectFile = async (root: string) => {
  const here = await Promise.all(
    NAMES.map((name) => Bun.file(path.join(root, name)).exists())
  );
  return NAMES.find((_, index) => here[index] === true);
};

const readFolders = async (
  root: string,
  file: string,
  key: string
): Promise<Project> => {
  let parsed: unknown = null;
  try {
    parsed = YAML.parse(await Bun.file(path.join(root, file)).text());
  } catch {
    return { message: `${file}: it could not be read as YAML`, ok: false };
  }
  const named = foldersIn(parsed, key);
  const folders = (named ?? []).filter(
    (folder) => typeof folder === "string" && folder !== ""
  );
  if (named === null || folders.length !== named.length) {
    return { message: `${file}: ${key} must be a list of folders`, ok: false };
  }
  const texts = folders.map(String);
  const outside = texts.find(isOutside);
  if (outside !== undefined) {
    return {
      message: `${file}: ${key} names ${outside}, which is outside the repository`,
      ok: false,
    };
  }
  return {
    found: { file, folders: [...new Set(texts.map(tidy))], key },
    ok: true,
  };
};

/**
 * The rule folders the repository's own project config names, when the
 * root has one. The engine reads the rest of that file itself, its utility
 * rules among them, since it starts in the root. Nothing is written.
 */
export const readProject = async (root: string): Promise<Project> => {
  const file = await projectFile(root);
  if (file === undefined) {
    return { ok: true };
  }
  const result = await readFolders(root, file, KEY);
  return result.ok && result.found?.folders.length === 0
    ? { ok: true }
    : result;
};

/** Utility folders are engine inputs, never regular rules to plan or count. */
export const previewUtilities = async (root: string) => {
  const file = await projectFile(root);
  if (file === undefined) {
    return null;
  }
  const result = await readFolders(root, file, "utilDirs");
  if (!result.ok) {
    throw new Error(result.message);
  }
  return result.found ?? null;
};
