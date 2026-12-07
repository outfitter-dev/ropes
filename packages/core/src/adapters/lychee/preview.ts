import { realpath, stat } from "node:fs/promises";
import path from "node:path";

import type { PreviewInput, StepInput } from "../adapter.ts";
import { chunkPaths } from "../batch.ts";
import { localTargets } from "./targets.ts";

const MODULES = "node_modules";

/**
 * The folder a missing target would be in. The preview keeps it as a folder
 * of its own, so the target is missing there for the same reason it is
 * missing in the checkout, wherever a preview would otherwise link.
 */
const isDirect = async (dir: string): Promise<boolean> => {
  const real = await realpath(dir).catch(() => null);
  return real === path.resolve(dir);
};

const holder = async (
  root: string,
  missing: string
): Promise<PreviewInput | undefined> => {
  let source = path.dirname(missing);
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- each parent depends on the previous path
    const found = await stat(source).catch(() => null);
    // A folder reached through a link cannot take an input, so the nearest
    // one above it that is a folder in its own right is kept.
    // eslint-disable-next-line no-await-in-loop -- each parent depends on the previous path
    if (found?.isDirectory() === true && (await isDirect(source))) {
      break;
    }
    const parent = path.dirname(source);
    if (parent === source) {
      return undefined;
    }
    source = parent;
  }
  const relative = path.relative(root, source);
  const [first] = relative.split(path.sep);
  // The root's own dependency folder is linked as a whole and takes no input.
  return relative !== "" && first !== ".." && first !== MODULES
    ? { directory: true, path: relative, source }
    : undefined;
};

/** Let the engine extract targets so previews share its Markdown grammar. */
export const previewInputs = async (
  command: string,
  input: StepInput
): Promise<PreviewInput[]> => {
  const files = new Set<string>();
  for (const paths of chunkPaths(input.paths)) {
    // eslint-disable-next-line no-await-in-loop -- match the executor's bounded batches
    for (const file of await localTargets(command, { ...input, paths })) {
      files.add(file);
    }
  }
  const selected = new Set(
    input.paths.map((file) => path.resolve(input.root, file))
  );
  const targets = await Promise.all(
    [...files].map(async (source): Promise<PreviewInput | undefined> => {
      if (selected.has(source)) {
        return undefined;
      }
      const found = await stat(source).catch(() => null);
      if (found === null) {
        // A missing target must remain missing in the preview's check.
        return await holder(input.root, source);
      }
      if ((await realpath(source)) !== path.resolve(source)) {
        throw new Error(
          `local link previews require direct target paths instead of symlink aliases: ${path.relative(input.root, source)}`
        );
      }
      const relative = path.relative(input.root, source);
      return relative === ""
        ? undefined
        : {
            ...(found.isDirectory() ? { directory: true } : {}),
            path: relative,
            source,
          };
    })
  );
  return targets.filter((target) => target !== undefined);
};
