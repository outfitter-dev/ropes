import { realpath, stat } from "node:fs/promises";
import path from "node:path";

import type { PreviewInput, StepInput } from "../adapter.ts";
import { parseStaticModuleConfig } from "../module-literal.ts";
import { GENERATED_PATH, PRESET_PATH, ROOT_PATH } from "./preset.ts";
import { relativeJsPlugins } from "./settings.ts";

const pluginFile = async (
  root: string,
  specifier: string
): Promise<PreviewInput | undefined> => {
  const parts = specifier.split(/[\\/]/u);
  if (
    parts.some(
      (part) => part === ".." || /^(?:node_modules|\.git)$/iu.test(part)
    )
  ) {
    return undefined;
  }
  const source = path.resolve(root, specifier);
  const relative = path.relative(root, source);
  if (path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`)) {
    return undefined;
  }
  // Copy only the named file. A plugin directory or link could pull in unrelated ignored files.
  if ((await realpath(source).catch(() => null)) !== source) {
    return undefined;
  }
  const found = await stat(source);
  return found.isFile() ? { path: relative, source } : undefined;
};

/** Discover explicitly named local plugins without evaluating the user's config. */
export const previewInputs = async ({
  root,
}: StepInput): Promise<PreviewInput[]> => {
  const config = Bun.file(path.join(root, ROOT_PATH));
  if (!(await config.exists())) {
    return [];
  }
  const parsed = parseStaticModuleConfig(await config.text(), {
    expectedImports: [GENERATED_PATH, PRESET_PATH],
    mode: "extends",
    pkg: "oxlint",
    rootPath: ROOT_PATH,
  });
  if (!parsed.ok) {
    return [];
  }
  const plugins = new Set(relativeJsPlugins(parsed.settings));
  const inputs = await Promise.all(
    [...plugins].map((plugin) => pluginFile(root, plugin))
  );
  return inputs.filter((file) => file !== undefined);
};
