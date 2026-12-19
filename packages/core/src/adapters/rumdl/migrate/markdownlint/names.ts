import { lstat } from "node:fs/promises";
import path from "node:path";

/** Runner configs that are scripts. Reading one means running it. */
export const RUNNER_SCRIPTS = [
  ".markdownlint-cli2.cjs",
  ".markdownlint-cli2.mjs",
];
/** Rules files that are scripts. */
export const RULE_SCRIPTS = [".markdownlint.cjs", ".markdownlint.mjs"];
export const SCRIPTS = [...RUNNER_SCRIPTS, ...RULE_SCRIPTS];
/** In the order markdownlint-cli2 prefers them. */
export const RUNNER_FILES = [
  ".markdownlint-cli2.jsonc",
  ".markdownlint-cli2.yaml",
];
export const RULE_FILES = [
  ".markdownlint.jsonc",
  ".markdownlint.json",
  ".markdownlint.yaml",
  ".markdownlint.yml",
];
export const PACKAGE = "package.json";
export const PACKAGE_KEY = "markdownlint-cli2";

/** Standalone legacy configs, which can be retired after a successful migration. */
export const CONFIG_FILES = [...SCRIPTS, ...RUNNER_FILES, ...RULE_FILES];
/** Preview also needs package.json, even though it must never be retired. */
export const CONFIG_INPUTS = [...CONFIG_FILES, PACKAGE];

export const isScript = (name: string): boolean => /\.[cm]js$/u.test(name);

/**
 * Loads a config that is a script, which runs it. Only a caller the person
 * allowed to run the repository's code has one to pass.
 */
export type ScriptReader = (root: string, name: string) => Promise<unknown>;

export const fileExists = (file: string): Promise<boolean> =>
  Bun.file(file).exists();

// A script entry must reach authorization even if it is a directory or a
// dangling link. Otherwise a failed comparison can look like no config at all.
const configExists = async (file: string): Promise<boolean> => {
  if (!isScript(file)) {
    return await fileExists(file);
  }
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ENOENT" || error.code === "ENOTDIR")
    ) {
      return false;
    }
    throw error;
  }
};

export const present = async (
  root: string,
  names: readonly string[],
  exists = configExists
): Promise<string[]> => {
  const found = await Promise.all(
    names.map((name) => exists(path.join(root, name)))
  );
  return names.filter((_, index) => found[index] === true);
};
