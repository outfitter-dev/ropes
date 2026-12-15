import path from "node:path";

import type { AllowedCode } from "../../../replaced.ts";
import { authorizeEntries, isScoped, localRuleEntry } from "./authorization.ts";
import { CONFIG_FILES, isScript, present } from "./names.ts";
import type { Rules } from "./source.ts";

const COMMAND = "markdownlint-cli2";

/** How a person lets a comparison run one kind of the repository's code. */
export const allowWith = (kind: string): string =>
  `Pass --allow-code=${kind} to \`rope compare\` to let it run`;

/** Runner settings that name code for the runner to load. */
const LOADS = ["customRules", "markdownItPlugins", "modulePaths"];

/** The settings of a runner's table that name code for it to load. */
export const loadedBy = (table: Rules): string[] =>
  LOADS.filter((key) => table[key] !== undefined);

type ExtensionEntries =
  | { readonly ok: true; readonly files: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** Exact local custom-rule entries admitted by a scoped grant. */
export const scopedExtensions = async (
  root: string,
  file: string,
  table: Rules,
  allowed: AllowedCode
): Promise<ExtensionEntries> => {
  if (!isScoped(allowed, "extensions")) {
    return { files: [], ok: true };
  }
  if (isScript(file)) {
    return {
      ok: false,
      reason: `scoped extensions cannot use the script-derived settings in ${file}`,
    };
  }
  const dynamic = ["markdownItPlugins", "modulePaths"].find(
    (key) => table[key] !== undefined
  );
  if (dynamic !== undefined) {
    return {
      ok: false,
      reason: `scoped extensions do not allow \`${dynamic}\` in ${file}`,
    };
  }
  const custom = table.customRules;
  if (custom === undefined) {
    return { files: [], ok: true };
  }
  if (!Array.isArray(custom)) {
    return {
      ok: false,
      reason: `scoped extensions require \`customRules\` in ${file} to be a list of local ./files`,
    };
  }
  const files: string[] = [];
  for (const value of custom) {
    const entry = localRuleEntry(value);
    if (entry === undefined) {
      return {
        ok: false,
        reason: `scoped extensions require every \`customRules\` entry in ${file} to be a local ./file`,
      };
    }
    files.push(entry);
  }
  const refused = await authorizeEntries(root, files, "extensions", allowed);
  return refused === undefined
    ? { files, ok: true }
    : { ok: false, reason: refused };
};

/**
 * Why a runner's settings keep it from being started as a check Ropes can
 * read. A setting that makes it fix files would write, a setting that
 * changes or drops its output leaves nothing to check the reading against,
 * and a setting that names a module has it run the repository's code, which
 * only `extensions` lets through.
 */
export const settingRefusal = (
  file: string,
  table: Rules,
  extensions = false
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
  const loads = extensions ? undefined : loadedBy(table)[0];
  return loads === undefined
    ? undefined
    : `\`${loads}\` in ${file} has ${COMMAND} load code from the repository, and a comparison does not run it. ${allowWith("extensions")}`;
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

/**
 * Why a config below the root keeps the runner from being started. A runner
 * file changes how it runs for one folder, and is never read. A rules file
 * that is a script is code the runner would load, which only `config` lets
 * through.
 */
export const nestedRefusal = (
  nested: readonly string[],
  config = false
): string | undefined => {
  const runner = nested.find((file) =>
    path.posix.basename(file).includes("-cli2")
  );
  if (runner !== undefined) {
    return `${runner} sets ${COMMAND} up for one folder, and Ropes did not read what it would do`;
  }
  const script = config ? undefined : nested.find(isScript);
  return script === undefined
    ? undefined
    : `${script} is a script ${COMMAND} would run for one folder, and a comparison does not run it. ${allowWith("config")}`;
};

/** Nested rules scripts that markdownlint would actually load. */
export const activeNestedScripts = (nested: readonly string[]): string[] => {
  const selected = new Set(
    nested.filter((file) => !isScript(file)).map(path.posix.dirname)
  );
  // CONFIG_FILES lists .cjs before .mjs, as the runner does.
  return nested.filter((file) => {
    const folder = path.posix.dirname(file);
    if (selected.has(folder)) {
      return false;
    }
    selected.add(folder);
    return true;
  });
};
