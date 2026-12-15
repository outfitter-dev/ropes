import { realpath } from "node:fs/promises";
import path from "node:path";

import type { Covered } from "../adapter.ts";
import type { Exit } from "../exec.ts";

const BUNDLED = /^bundled:\/\/\/libs\/lib(?:\.[a-z0-9]+)*\.d\.ts$/u;
const LIBRARY =
  /\/node_modules\/(?:typescript|@typescript\/typescript-[\w-]+)\/lib\/lib(?:\.[a-z0-9]+)*\.d\.ts$/u;
const CLEAN = /^(?:✓ )?No type errors in \d+ files?(?: \[[^\r\n]+\])?$/u;

const incomplete = (reason: string): Covered => ({ ok: false, reason });

const installedDependency = (file: string, present: ReadonlySet<string>) =>
  !present.has(file) && file.split("/").includes("node_modules");

const invalidInput = (file: string): boolean => {
  const portable = file.replaceAll(path.sep, "/");
  return (
    !path.isAbsolute(file) ||
    portable.includes("\\") ||
    portable.split("/").some((part) => part === ".." || part === ".")
  );
};

const outside = (file: string): boolean =>
  path.isAbsolute(file) || file === ".." || file.startsWith("../");

// A dry run links installed packages from the original checkout. Accept a
// dependency only through that same link, never a source file outside the copy.
const linkedDependency = async (
  root: string,
  checkout: string | undefined,
  target: string,
  present: ReadonlySet<string>
): Promise<boolean> => {
  if (checkout === undefined || checkout === root) {
    return false;
  }
  const file = path.relative(checkout, target).replaceAll(path.sep, "/");
  return (
    !outside(file) &&
    installedDependency(file, present) &&
    (await realpath(path.join(root, file)).catch(() => null)) === target
  );
};

// Only dependency and compiler support files can be discarded. An imported
// declaration in a generated directory is still part of the local program.
export const localInputs = async (
  root: string,
  lines: readonly string[],
  source: "bun" | "tsc",
  present: ReadonlySet<string>,
  includeData: boolean,
  checkout?: string
): Promise<Covered> => {
  const files = new Set<string>();
  for (const line of lines) {
    if (line === "" || (source === "bun" && BUNDLED.test(line))) {
      continue;
    }
    if (invalidInput(line)) {
      return incomplete(`${source} printed an unusable project input`);
    }
    const target = await realpath(line).catch(() => null);
    if (target === null) {
      return incomplete(`${source} listed a missing project input`);
    }
    const relative = path.relative(root, target).replaceAll(path.sep, "/");
    if (outside(relative)) {
      if (
        (source === "tsc" && LIBRARY.test(target.replaceAll(path.sep, "/"))) ||
        (await linkedDependency(root, checkout, target, present))
      ) {
        continue;
      }
      return incomplete(
        `${source} listed a project input outside the workspace`
      );
    }
    if (installedDependency(relative, present)) {
      continue;
    }
    if (
      path.relative(target, line) !== "" ||
      !/\.(?:[mc]?ts|tsx|json)$/u.test(relative) ||
      !(await Bun.file(target).exists())
    ) {
      return incomplete(
        `${source} listed a noncanonical or unsupported project input`
      );
    }
    if (includeData || !relative.endsWith(".json")) {
      files.add(relative);
    }
  }
  return [...files].some((file) => !file.endsWith(".json"))
    ? { files: [...files].toSorted(), ok: true }
    : incomplete(`${source} listed no local TypeScript inputs`);
};

export const listedInputs = async (
  root: string,
  run: Exit,
  source: "bun" | "tsc",
  present: ReadonlySet<string>,
  includeData: boolean,
  checkout?: string
): Promise<Covered> => {
  const stderr = run.stderr.trim();
  if (
    run.exitCode !== 0 ||
    (stderr !== "" && (source !== "bun" || !CLEAN.test(stderr)))
  ) {
    const diagnostic = run.stdout
      .split(/\r?\n/u)
      .find((line) => /\berror TS\d+:/u.test(line));
    const detail = diagnostic === undefined ? "" : `: ${diagnostic}`;
    return incomplete(
      `${source} could not list its project inputs cleanly${detail}`
    );
  }
  return await localInputs(
    root,
    run.stdout.split(/\r?\n/u),
    source,
    present,
    includeData,
    checkout
  );
};
