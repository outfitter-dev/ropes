import { lstat, readlink, realpath } from "node:fs/promises";
import path from "node:path";

import type { PreviewInput, StepInput } from "../adapter.ts";
import { parseStaticModuleConfig } from "../module-literal.ts";
import { GENERATED_PATH, PRESET_PATH, ROOT_PATH } from "./preset.ts";
import { relativeJsPlugins } from "./settings.ts";

const scanner = new Bun.Transpiler({ loader: "ts" });
const excluded = /^(?:node_modules|\.git)$/iu;

const localFile = (root: string, dir: string, specifier: string) => {
  if (
    path.isAbsolute(specifier) ||
    specifier.split(/[\\/]/u).some((p) => excluded.test(p))
  ) {
    return null;
  }
  const file = path.resolve(dir, specifier);
  const relative = path.relative(root, file);
  if (
    path.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`)
  ) {
    return null;
  }
  return file;
};

/** Read literal imports only. The engine reports invalid or missing modules. */
const imports = async (source: string) => {
  if (!/\.[cm]?[jt]sx?$/iu.test(source)) {
    return [];
  }
  const text = await Bun.file(source).text();
  try {
    return scanner
      .scanImports(text)
      .map((entry) => entry.path)
      .filter((name) => /^\.{1,2}[\\/]/u.test(name));
  } catch {
    return [];
  }
};

/** Walk files named by the plugin, never an entire ignored directory. */
const pluginFiles = async (root: string, plugins: readonly string[]) => {
  const pending = new Set<string>();
  const inputs: PreviewInput[] = [];
  const add = (dir: string, name: string) => {
    const file = localFile(root, dir, name);
    if (file !== null) {
      pending.add(file);
    }
  };
  for (const name of plugins) {
    add(root, name);
  }
  // Set visits newly added imports once, including cycles and shared modules.
  for (const source of pending) {
    const dir = path.dirname(source);
    if ((await realpath(dir).catch(() => null)) !== dir) {
      continue;
    }
    const file = await lstat(source).catch(() => null);
    const relative = path.relative(root, source);
    if (file === null) {
      continue;
    }
    if (file.isSymbolicLink()) {
      const target = localFile(root, dir, await readlink(source));
      if (
        target === null ||
        (await realpath(source).catch(() => null)) !== target ||
        (await realpath(target).catch(() => null)) !== target
      ) {
        continue;
      }
      const destination = await lstat(target);
      if (destination.isFile()) {
        inputs.push({ link: true, path: relative, source });
        pending.add(target);
      }
    } else if (file.isFile()) {
      inputs.push({ path: relative, source });
      for (const name of await imports(source)) {
        add(dir, name);
      }
    }
  }
  return inputs;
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
  return parsed.ok
    ? await pluginFiles(root, relativeJsPlugins(parsed.settings))
    : [];
};
