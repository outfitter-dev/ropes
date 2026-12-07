import path from "node:path";

import { z } from "zod";

import {
  isScript,
  PACKAGE,
  PACKAGE_KEY,
  present,
  RULE_FILES,
  RULE_SCRIPTS,
  RUNNER_FILES,
  RUNNER_SCRIPTS,
  SCRIPTS,
} from "./names.ts";
import type { ScriptReader } from "./names.ts";
import { runnerNotes, SETTLED } from "./notes.ts";

export {
  CONFIG_FILES,
  CONFIG_INPUTS,
  PACKAGE,
  PACKAGE_KEY,
  present,
} from "./names.ts";
export type { ScriptReader } from "./names.ts";

const Table = z.record(z.string(), z.unknown());

export type Rules = Readonly<Record<string, unknown>>;

/** The old Markdown linter's config, when the repository has one. */
export type Source =
  | { readonly kind: "none" }
  | {
      readonly kind: "blocked";
      readonly message: string;
      /** Set when the file is a script that was not run. */
      readonly script?: string;
    }
  | {
      readonly kind: "found";
      /** Root-relative, for messages. */
      readonly file: string;
      readonly rules: Rules;
      /** Settings beside the rules that have no place in the new config. */
      readonly notes: readonly string[];
      /** The notes that leave nothing for a person to move over. */
      readonly settled: readonly string[];
    };

const parse = (name: string, text: string): unknown =>
  name.endsWith(".yaml") || name.endsWith(".yml")
    ? Bun.YAML.parse(text)
    : Bun.JSONC.parse(text);

const unreadable = (file: string): Source => ({
  kind: "blocked",
  message: `Ropes could not read the old Markdown rules in ${file}. Fix or remove that file, or write a .rumdl.toml by hand.`,
});

const packageTable = async (root: string): Promise<unknown> => {
  const file = Bun.file(path.join(root, PACKAGE));
  if (!(await file.exists())) {
    return undefined;
  }
  try {
    const table = Table.safeParse(Bun.JSONC.parse(await file.text()));
    return table.success ? table.data[PACKAGE_KEY] : undefined;
  } catch {
    return undefined;
  }
};

const readFile = async (
  root: string,
  name: string,
  script?: ScriptReader
): Promise<unknown> => {
  try {
    return isScript(name)
      ? await script?.(root, name)
      : parse(name, await Bun.file(path.join(root, name)).text());
  } catch {
    return undefined;
  }
};

const tableOf = async (
  root: string,
  name: string,
  inPackage: unknown,
  script?: ScriptReader
): Promise<Rules | undefined> => {
  const raw = name === PACKAGE ? inPackage : await readFile(root, name, script);
  const table = Table.safeParse(raw);
  return table.success ? table.data : undefined;
};

/** The rules in a runner's `config` block, when no rules file replaces it. */
const fromRunner = (
  file: string,
  table: Rules,
  notes: Pick<Source & { kind: "found" }, "notes" | "settled">
): Source => {
  const rules = Table.safeParse(table.config ?? {});
  return rules.success
    ? { file, kind: "found", ...notes, rules: rules.data }
    : {
        kind: "blocked",
        message: `The \`config\` block in ${file} is not a table of rules.`,
      };
};

/** The runner file the old linter reads, and what it holds. */
const runnerOf = async (
  root: string,
  names: readonly string[],
  inPackage: unknown,
  script?: ScriptReader
) => {
  const [file, ...spare] = names;
  const table =
    file === undefined
      ? undefined
      : await tableOf(root, file, inPackage, script);
  return { file, spare, table };
};

/** The runner files the old linter looks for, scripts only for a reader. */
const runnerNames = (script?: ScriptReader): string[] =>
  script === undefined ? RUNNER_FILES : [...RUNNER_FILES, ...RUNNER_SCRIPTS];

/**
 * The runner file the old linter reads, with its table. Undefined when there
 * is none, when it cannot be read, or when a script stands in for it and no
 * reader was given to run it.
 */
export const runnerIn = async (
  root: string,
  script?: ScriptReader
): Promise<{ file: string; table: Rules } | undefined> => {
  const [scripts, runners, inPackage] = await Promise.all([
    present(root, SCRIPTS),
    present(root, runnerNames(script)),
    packageTable(root),
  ]);
  const { file, table } = await runnerOf(
    root,
    [...runners, ...(inPackage === undefined ? [] : [PACKAGE])],
    inPackage,
    script
  );
  const held = script === undefined && scripts.length > 0;
  return held || file === undefined || table === undefined
    ? undefined
    : { file, table };
};

/**
 * Finds the config the old linter would have used and reads its rules. A
 * rules file replaces the `config` block of a runner file beside it, as it
 * does for the old linter, and the runner's other settings still get a note.
 * Any file that was not read is named, so nothing is passed over in silence.
 * A script is run only by the reader a caller passes, and never without one.
 */
export const findSource = async (
  root: string,
  script?: ScriptReader
): Promise<Source> => {
  const [scripts, runners, plain, inPackage] = await Promise.all([
    present(root, SCRIPTS),
    present(root, runnerNames(script)),
    present(
      root,
      script === undefined ? RULE_FILES : [...RULE_FILES, ...RULE_SCRIPTS]
    ),
    packageTable(root),
  ]);
  const [first] = scripts;
  if (script === undefined && first !== undefined) {
    return {
      kind: "blocked",
      message: `${first} is a script, and Ropes does not run it to read the old Markdown rules. Write the rules this repository still wants into a new .rumdl.toml by hand.`,
      script: first,
    };
  }
  const runner = await runnerOf(
    root,
    [...runners, ...(inPackage === undefined ? [] : [PACKAGE])],
    inPackage,
    script
  );
  const [rulesFile, ...spareRules] = plain;
  if (runner.file !== undefined && runner.table === undefined) {
    return unreadable(runner.file);
  }
  const held =
    runner.file !== undefined && runner.table !== undefined
      ? { file: runner.file, table: runner.table }
      : undefined;
  const notes = [
    ...(held === undefined ? [] : runnerNotes(held.file, held.table)),
    ...[...runner.spare, ...spareRules].map(
      (name) => `${name} also holds Markdown rules and was not read.`
    ),
  ];
  const settled =
    held === undefined
      ? []
      : runnerNotes(held.file, held.table, (key) => SETTLED.has(key));
  if (rulesFile === undefined) {
    return held === undefined
      ? { kind: "none" }
      : fromRunner(held.file, held.table, { notes, settled });
  }
  const rules = await tableOf(root, rulesFile, inPackage, script);
  if (rules === undefined) {
    return unreadable(rulesFile);
  }
  const replaced =
    held?.table.config === undefined
      ? []
      : [
          `The \`config\` block in ${held.file} was not read, because ${rulesFile} replaces it.`,
        ];
  return {
    file: rulesFile,
    kind: "found",
    notes: [...replaced, ...notes],
    rules,
    // The old linter did not read that block either.
    settled: [...replaced, ...settled],
  };
};
