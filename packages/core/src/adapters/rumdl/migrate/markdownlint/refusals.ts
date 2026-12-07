import path from "node:path";

import { CONFIG_FILES, present } from "./source.ts";
import type { Rules } from "./source.ts";

const COMMAND = "markdownlint-cli2";

/**
 * Config files in a folder below the root that the old runner would not
 * just read rules from: a runner file changes how it runs, and a script
 * is code it would load.
 */
const RUNS = (name: string): boolean =>
  name.includes("-cli2") || /\.[cm]js$/u.test(name);

/** Runner settings that name code for the runner to load. */
const LOADS = ["customRules", "markdownItPlugins", "modulePaths"];

/**
 * Why a runner's settings keep it from being started as a check Ropes can
 * read. A setting that makes it fix files would write, a setting that
 * changes or drops its output leaves nothing to check the reading against,
 * and a setting that names a module has it run the repository's code.
 */
export const settingRefusal = (
  file: string,
  table: Rules
): string | undefined => {
  // The runner takes any truthy value, so only a plain "off" is let through.
  if (table.fix !== undefined && table.fix !== false) {
    return `\`fix\` in ${file} makes ${COMMAND} write, and a comparison writes nothing`;
  }
  if (table.outputFormatters !== undefined) {
    return `\`outputFormatters\` in ${file} changes what ${COMMAND} prints`;
  }
  if (table.noProgress !== undefined && table.noProgress !== false) {
    return `\`noProgress\` in ${file} keeps ${COMMAND} from printing the count Ropes checks its reading against`;
  }
  const loads = LOADS.find((key) => table[key] !== undefined);
  return loads === undefined
    ? undefined
    : `\`${loads}\` in ${file} has ${COMMAND} load code from the repository, and a comparison does not run it`;
};

/** Every folder between the root and a file, the root itself left out. */
const above = (file: string): string[] => {
  const folders: string[] = [];
  for (
    let folder = path.posix.dirname(file);
    folder !== "." && folder !== "/";
    folder = path.posix.dirname(folder)
  ) {
    folders.push(folder);
  }
  return folders;
};

/**
 * The old linter's config files in the folders between the root and
 * `paths`. The runner reads every one of them for the files below it.
 */
export const nestedConfigs = async (
  root: string,
  paths: readonly string[]
): Promise<string[]> => {
  const folders = [...new Set(paths.flatMap(above))].toSorted();
  const found = await Promise.all(
    folders.map(async (folder) => {
      const names = await present(path.join(root, folder), CONFIG_FILES);
      return names.map((name) => `${folder}/${name}`);
    })
  );
  return found.flat();
};

/** Why a config below the root keeps the runner from being started. */
export const nestedRefusal = (
  nested: readonly string[]
): string | undefined => {
  const first = nested.find((file) => RUNS(path.posix.basename(file)));
  return first === undefined
    ? undefined
    : `${first} sets ${COMMAND} up for one folder, and Ropes did not read what it would do`;
};
