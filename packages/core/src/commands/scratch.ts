import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { PreviewInput } from "../adapters/adapter.ts";
import { toRootRelative } from "../config/root.ts";
import { filesUnder } from "./files.ts";
import {
  inModules,
  linkModules,
  linkPackageModules,
  nest,
} from "./scratch-modules.ts";

const under = (dir: string, file: string): boolean =>
  file === dir || file.startsWith(`${dir}${path.sep}`);

/**
 * Whether a path ends up in installed dependencies, the root's or a
 * package's. The copy links to those folders, so a link kept into one would
 * let a step write to the checkout.
 */
const reachesModules = async (root: string, file: string) => {
  try {
    const [base, real] = await Promise.all([
      realpath(root),
      realpath(path.join(root, file)),
    ]);
    return inModules(path.relative(base, real));
  } catch {
    return false;
  }
};

/**
 * The target of a link that is relative, stays inside the root and does not
 * lead into the installed dependencies. Such a link means the same thing in
 * the copy. Any other path gets null.
 */
const innerLink = async (
  root: string,
  file: string
): Promise<string | null> => {
  try {
    const target = await readlink(path.join(root, file));
    const reached = path.relative(root, path.resolve(root, file, "..", target));
    const inside =
      !path.isAbsolute(target) &&
      !path.isAbsolute(reached) &&
      !under("..", reached) &&
      // The path the link names counts as well as where it ends up: a
      // dependency can itself be a link to somewhere else in the checkout.
      !inModules(reached) &&
      !(await reachesModules(root, file));
    return inside ? target : null;
  } catch {
    return null;
  }
};

/** Thrown when a file that exists could not be copied. */
export class CopyError extends Error {
  constructor(file: string) {
    super(`the dry run could not copy ${file}, so it did not run`);
    this.name = "CopyError";
  }
}

const isFile = async (file: string): Promise<boolean> => {
  try {
    const found = await stat(file);
    return found.isFile();
  } catch {
    return false;
  }
};

const place = async (root: string, copy: string, file: string) => {
  const target = await innerLink(root, file);
  try {
    // A link that leads elsewhere is copied as the content it reaches, so a
    // step in the copy can never write through it.
    await (target === null
      ? copyFile(path.join(root, file), path.join(copy, file))
      : symlink(target, path.join(copy, file)));
  } catch {
    // A broken link or a directory is left out: no step can read it. A file
    // that is there but did not copy would make the copy tell a different
    // story from the checkout, for example by losing an engine's config.
    if (await isFile(path.join(root, file))) {
      throw new CopyError(file);
    }
  }
};

/**
 * Runs `body` against a temporary copy of the root and removes it afterwards.
 * The copy holds what git would let you commit, plus every path in `also`, so
 * an engine finds its own config there and a file the caller named is present
 * even when git ignores it. Other ignored files are not copied. Installed
 * dependencies at the root, above it and in the packages inside it are
 * linked, not copied.
 */
export const withCopy = async <T>(
  root: { readonly root: string; readonly vcsRoot: string },
  also: readonly string[],
  body: (copy: string) => Promise<T>,
  inputs: readonly PreviewInput[] = []
): Promise<T> => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-dry-")));
  try {
    const copy = await nest(root.root, base);
    const files = [...new Set([...(await filesUnder(root, "")), ...also])];
    const dirs = new Set(files.map((file) => path.dirname(file)));
    await Promise.all(
      [...dirs].map((dir) => mkdir(path.join(copy, dir), { recursive: true }))
    );
    await Promise.all(files.map((file) => place(root.root, copy, file)));
    await linkModules(root.root, copy);
    await linkPackageModules(root.root, copy, dirs, inputs);
    for (const input of inputs) {
      const target = path.join(copy, input.path);
      // eslint-disable-next-line no-await-in-loop -- validate before each snapshot is materialized
      const located = await toRootRelative(copy, copy, target);
      if (!located.ok) {
        throw new CopyError(input.path);
      }
      try {
        if (input.directory === true) {
          // eslint-disable-next-line no-await-in-loop -- each destination is checked before creation
          await mkdir(target, { recursive: true });
          continue;
        }
        // eslint-disable-next-line no-await-in-loop -- each input is checked before any writes to its destination
        await mkdir(path.dirname(target), { recursive: true });
        // A fresh destination prevents copies through descendant links left
        // by the generic repository snapshot.
        // eslint-disable-next-line no-await-in-loop -- remove only this already validated scratch path
        await rm(target, { force: true, recursive: true });
        // Dereferencing makes the snapshot independent of source symlinks.
        // eslint-disable-next-line no-await-in-loop -- copy each validated input once
        await cp(input.source, target, { dereference: true, recursive: true });
      } catch {
        throw new CopyError(input.path);
      }
    }
    return await body(copy);
  } finally {
    await rm(base, { force: true, recursive: true });
  }
};
