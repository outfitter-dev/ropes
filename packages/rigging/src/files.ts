import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { SourceFile } from "./types.ts";

const omitted = new Set([
  ".git",
  ".jj",
  ".repos",
  ".worktrees",
  "node_modules",
  "dist",
  "build",
  "coverage",
]);
const supported =
  /\.(?:[cm]?[jt]sx?|md|markdown|ya?ml|toml|json|[jt]sx?\.txt)$/iu;

export interface Files {
  directories: string[];
  files: SourceFile[];
  skipped: string[];
  errors: { path: string; message: string }[];
}

/** Read source data without loading repository modules or following links. */
export const readSources = async (root: string): Promise<Files> => {
  const result: Files = { directories: [], errors: [], files: [], skipped: [] };
  const visit = async (relative: string): Promise<void> => {
    const directory = path.join(root, relative);
    try {
      const entries = await readdir(directory, { withFileTypes: true });
      result.directories.push(relative || ".");
      await Promise.all(
        entries
          .toSorted((a, b) => a.name.localeCompare(b.name))
          .map(async (entry) => {
            const name = path.posix.join(relative, entry.name);
            if (
              entry.isSymbolicLink() ||
              (entry.isDirectory() && omitted.has(entry.name))
            ) {
              result.skipped.push(name);
            } else if (entry.isDirectory()) {
              await visit(name);
            } else if (entry.isFile() && supported.test(entry.name)) {
              try {
                result.files.push({
                  content: await readFile(path.join(root, name), "utf-8"),
                  path: name,
                });
              } catch (error) {
                result.errors.push({
                  message:
                    error instanceof Error ? error.message : String(error),
                  path: name,
                });
              }
            }
          })
      );
    } catch (error) {
      result.errors.push({
        message: error instanceof Error ? error.message : String(error),
        path: relative || ".",
      });
    }
  };
  await visit("");
  result.directories = result.directories.toSorted();
  result.files = result.files.toSorted((a, b) => a.path.localeCompare(b.path));
  result.skipped = result.skipped.toSorted();
  return result;
};
