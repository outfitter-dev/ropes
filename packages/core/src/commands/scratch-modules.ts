import { mkdir, stat, symlink } from "node:fs/promises";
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

/**
 * Installed dependencies are not copied, but an engine's config may import
 * from them. The copy gets a link to the root's own folder instead.
 */
export const linkModules = async (root: string, copy: string) => {
  try {
    if (await isDir(path.join(root, MODULES))) {
      await symlink(path.join(root, MODULES), path.join(copy, MODULES));
    }
  } catch {
    // A copied file already has that name.
  }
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
  inputs: readonly PreviewInput[]
) => {
  const copied = inputs.map((input) => partsOf(input.path));
  const holdsInput = (dir: string): boolean => {
    const held = [...partsOf(dir), MODULES];
    return copied.some((parts) => held.every((part, at) => parts[at] === part));
  };
  const folders = new Set<string>();
  for (const held of dirs) {
    for (let dir = held; dir !== "." && dir !== ""; dir = path.dirname(dir)) {
      folders.add(dir);
    }
  }
  await Promise.all(
    [...folders]
      .filter((dir) => !inModules(dir) && !holdsInput(dir))
      .map(async (dir) => {
        const modules = path.join(root, dir, MODULES);
        try {
          if (await isDir(modules)) {
            await symlink(modules, path.join(copy, dir, MODULES));
          }
        } catch {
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
    // eslint-disable-next-line no-await-in-loop
    await symlink(modules, path.join(copy, MODULES));
    copy = path.join(copy, "in");
    // eslint-disable-next-line no-await-in-loop
    await mkdir(copy);
  }
  return copy;
};
