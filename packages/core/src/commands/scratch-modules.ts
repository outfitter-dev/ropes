import {
  lstat,
  mkdir,
  readdir,
  realpath,
  stat,
  symlink,
} from "node:fs/promises";
import path from "node:path";

import type { PreviewInput } from "../adapters/adapter.ts";

export const MODULES = "node_modules";

/** A path's parts, whichever separator the caller built it with. */
const partsOf = (file: string): string[] => file.split(/[\\/]/u);

/** Whether a root-relative path is in a dependency folder, at any depth. */
export const inModules = (file: string): boolean =>
  partsOf(file).includes(MODULES);

const isDir = async (dir: string): Promise<boolean> => {
  try {
    const found = await stat(dir);
    return found.isDirectory();
  } catch {
    return false;
  }
};

// A link to an entire install would resolve workspace imports against the
// original sources, sometimes loading one file from both trees. Route local
// packages into the copy while keeping external packages in their install.
const linkPackages = async (
  root: string,
  copy: string,
  modules: string,
  destination: string,
  scoped = false
): Promise<void> => {
  // A tracked declaration can already occupy part of this directory. Keep
  // the snapshot and fill gaps beside it, never following a copied link.
  const existing = await lstat(destination).catch(() => null);
  if (existing === null) {
    await mkdir(destination);
  } else if (!existing.isDirectory()) {
    throw new Error("Project dependencies require a directory in the preview");
  }
  const snapshot = await readdir(destination, { withFileTypes: true });
  const copied = new Map(snapshot.map((entry) => [entry.name, entry]));
  const entries = await readdir(modules, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const source = path.join(modules, entry.name);
      const link = path.join(destination, entry.name);
      const previous = copied.get(entry.name);
      if (
        entry.isDirectory() &&
        (previous?.isDirectory() === true ||
          (!scoped && entry.name.startsWith("@") && previous === undefined))
      ) {
        await linkPackages(root, copy, source, link, true);
        return;
      }
      if (previous !== undefined) {
        return;
      }
      const resolved = entry.isSymbolicLink()
        ? await realpath(source).catch(() => source)
        : source;
      const relative = path.relative(root, resolved);
      const local =
        relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative) &&
        !inModules(relative);
      const target = local ? path.join(copy, relative) : source;
      await symlink(target, link, (await isDir(target)) ? "junction" : "file");
    })
  );
};

const linkInstall = async (
  root: string,
  copy: string,
  dir: string,
  project: boolean
) => {
  const modules = path.join(root, dir, MODULES);
  if (!(await isDir(modules))) {
    return;
  }
  const target = path.join(copy, dir, MODULES);
  await (project
    ? linkPackages(root, copy, modules, target)
    : symlink(modules, target));
};

/**
 * A package inside the root can have dependencies of its own, which the
 * root's folder does not hold. Each folder that holds a copied file, and
 * each folder above one, gets a link to its own dependency folder when the
 * checkout has one there. Nothing is walked to find them. A folder that a
 * preview input is copied into keeps a real folder of its own, so that copy
 * stays apart from the checkout.
 */
export const linkPackageModules = async (
  root: string,
  copy: string,
  dirs: ReadonlySet<string>,
  inputs: readonly PreviewInput[],
  project: boolean
) => {
  const copied = inputs.map((input) => partsOf(input.path));
  const holdsInput = (dir: string): boolean => {
    const held = [...partsOf(dir), MODULES];
    return copied.some((parts) => held.every((part, at) => parts[at] === part));
  };
  const folders = new Set<string>(["."]);
  for (const held of dirs) {
    for (let dir = held; dir !== "." && dir !== ""; dir = path.dirname(dir)) {
      folders.add(dir);
    }
  }
  await Promise.all(
    [...folders]
      .filter((dir) => !inModules(dir) && !holdsInput(dir))
      .map(async (dir) => {
        try {
          await linkInstall(root, copy, dir, project);
        } catch (error) {
          if (project) {
            throw error;
          }
          // Copied files are already there under that name.
        }
      })
  );
};

/** The dependency folders above the root, the farthest first. */
const modulesAbove = async (root: string): Promise<string[]> => {
  const above: string[] = [];
  for (
    let dir = path.dirname(root);
    dir !== path.dirname(dir);
    dir = path.dirname(dir)
  ) {
    above.unshift(path.join(dir, MODULES));
  }
  const kept = await Promise.all(above.map((dir) => isDir(dir)));
  return above.filter((_, index) => kept[index] === true);
};

/**
 * Makes the folder the copy goes in. A root inside a workspace imports from
 * the dependency folders above it too, so the copy sits one folder deep for
 * each of those, with a link to it beside each level. A package is then
 * found from the copy exactly where it is found from the root.
 */
export const nest = async (root: string, base: string): Promise<string> => {
  let copy = base;
  for (const modules of await modulesAbove(root)) {
    // Each level holds the next, so they are made in order.
    await symlink(modules, path.join(copy, MODULES));
    copy = path.join(copy, "in");
    await mkdir(copy);
  }
  return copy;
};
