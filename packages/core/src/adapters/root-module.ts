import path from "node:path";

import type { ManagedFile, Wanted } from "./managed.ts";

/** A root config that is a TypeScript module and builds on a kept preset. */
export interface ModuleRoot {
  /** Additional kept module paths still accepted (e.g. preset when tool table is empty). */
  readonly alsoAccept?: readonly string[];
  /** The root config, root-relative. */
  readonly path: string;
  /** The managed module the root config should import, root-relative. */
  readonly preset: string;
  /** Other files the tool reads its config from, root-relative. */
  readonly siblings: readonly string[];
  /** What a new root config holds. */
  readonly fresh: string;
  /** How the config uses the import, as the end of a sentence. */
  readonly use: string;
  /** The Ropes config table whose `preset` key switches this off. */
  readonly table: string;
}

const scanner = new Bun.Transpiler({ loader: "ts" });

/** Whether the module imports any accepted managed config, by any spelling of its path. */
const importsAny = (
  text: string,
  rootPath: string,
  targets: readonly string[]
): boolean => {
  const here = path.posix.dirname(rootPath);
  const accepted = new Set(
    targets.flatMap((target) => [target, target.replace(/\.ts$/u, "")])
  );
  return scanner.scan(text).imports.some((found) => {
    if (!found.path.startsWith("./") && !found.path.startsWith("../")) {
      return false;
    }
    const resolved = path.posix.normalize(path.posix.join(here, found.path));
    return accepted.has(resolved);
  });
};

export const importsModule = (
  text: string,
  rootPath: string,
  target: string
): boolean => {
  try {
    return importsAny(text, rootPath, [target]);
  } catch {
    return false;
  }
};

const off = (options: ModuleRoot): string =>
  `set \`preset = false\` under \`[${options.table}]\` in the Ropes config`;

const fresh = async (root: string, options: ModuleRoot): Promise<Wanted> => {
  const found = await Promise.all(
    options.siblings.map((name) => Bun.file(path.join(root, name)).exists())
  );
  const other = options.siblings.find((_, index) => found[index] === true);
  return other === undefined
    ? { ok: true, text: options.fresh }
    : {
        message: `This repository keeps its config in ${other}, which cannot build on the preset Ropes keeps, and Ropes will not write ${options.path} beside it. Move those settings into ${options.path}, or ${off(options)}.`,
        ok: false,
      };
};

/**
 * The root config must import the kept config. A missing file is written whole.
 * Any other file is the repository's own and a module a person wrote, so
 * Ropes says what to add and writes nothing.
 */
export const moduleRoot = (options: ModuleRoot): ManagedFile => ({
  beside: options.siblings,
  layer: "root",
  path: options.path,
  want: async (current, root) => {
    if (current === null) {
      return await fresh(root, options);
    }
    const own = `${options.path} is the repository's own, so Ropes will not rewrite it.`;
    let imported = false;
    const accepted = [options.preset, ...(options.alsoAccept ?? [])];
    try {
      imported = importsAny(current, options.path, accepted);
    } catch {
      return {
        message: `${own} It is not valid TypeScript, so Ropes cannot tell whether it builds on the preset.`,
        ok: false,
      };
    }
    return imported
      ? { ok: true, text: current }
      : {
          message: `${own} It does not import the preset Ropes keeps. Add \`import preset from "./${options.preset}";\` and ${options.use}, or ${off(options)}.`,
          ok: false,
        };
  },
});
