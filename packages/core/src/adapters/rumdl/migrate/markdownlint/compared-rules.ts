import { exec } from "../../../exec.ts";
import type { ReplacedRules } from "../../../replaced.ts";
import { knows, running } from "./asked.ts";
import { resolvedOver, ruleDelta } from "./rule-delta.ts";
import {
  ask,
  imported,
  KnownSchema,
  renamed,
  SectionsSchema,
} from "./rules.ts";
import { findSource } from "./source.ts";
import type { Rules } from "./source.ts";
import { lookup, stated } from "./stated.ts";
import type { KnownRule } from "./stated.ts";
import { presetValue, translate } from "./translate.ts";
import type { Renames, Sections } from "./translate.ts";

const TOOL = "markdownlint";
const COMMAND = "rumdl";

const unread = (reason: string): ReplacedRules => ({
  ok: false,
  reason,
  tool: TOOL,
});

/** What the engine said when it could not print its settings from the root. */
const refused = async (
  command: string,
  root: string,
  args: readonly string[]
): Promise<string | undefined> => {
  try {
    const ran = await exec([Bun.which(command) ?? command, ...args], root);
    const said = ran.stderr.trim().split("\n")[0] ?? "";
    return ran.exitCode !== 0 && said !== "" ? said : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The engine's translation, set right against the engine itself. Its
 * importer copies an option it does not have and drops some it does, so
 * the engine is asked by name for each option the old config states. One the engine does not have is taken out, and is then reported as
 * having no equivalent. One it has and dropped is put back.
 */
const fitted = async (
  command: string,
  root: string,
  input: {
    readonly imported: Sections;
    readonly known: readonly KnownRule[];
    readonly rules: Rules;
    readonly settings: Sections;
  },
  renames: Renames
): Promise<Sections> => {
  const idOf = lookup(input.known);
  const asked = [...stated(input.rules, idOf).options].flatMap(([id, keys]) =>
    [...keys]
      .filter(([key]) => key !== "enabled" && !renames.has(`${id}.${key}`))
      .map(([key, old]) => ({ id, key, value: old.value }))
  );
  const answers = await Promise.all(
    asked.map(
      async (one) =>
        // An option with a value here is one the engine has.
        presetValue(input.settings, one.id, one.key) !== undefined ||
        (await knows(command, root, one.id, one.key))
    )
  );
  const sections: Record<string, Readonly<Record<string, unknown>>> = {
    ...input.imported,
  };
  for (const [index, { id, key, value }] of asked.entries()) {
    const name = Object.keys(sections).find((each) => idOf(each) === id) ?? id;
    const { [key]: carried, ...rest } = sections[name] ?? {};
    if (answers[index] === true) {
      sections[name] = { ...rest, [key]: carried ?? value };
    } else if (carried !== undefined) {
      sections[name] = rest;
    }
  }
  return sections;
};

/**
 * How the old Markdown linter's rules differ from the ones the engine
 * resolves from the root. The old config is read as data, and a config that
 * is a script is not read at all. The engine is asked for its translation of
 * that config, its catalog, its settings and the rules it runs. Nothing runs
 * the old linter, and the engine is handed no file.
 */
export const oldRules = async (
  root: string,
  command = COMMAND
): Promise<ReplacedRules | null> => {
  const source = await findSource(root);
  if (source.kind === "none") {
    return null;
  }
  if (source.kind === "blocked") {
    return unread(source.message);
  }
  const settings = ["config", "--output", "json"];
  const [translation, catalog, defaults, resolved, runs] = await Promise.all([
    imported(command, source.rules),
    ask(command, ["rule", "--output-format", "json"]),
    ask(command, [...settings, "--defaults"], root),
    ask(command, settings, root),
    running(command, root),
  ]);
  const sections = SectionsSchema.safeParse(translation);
  const known = KnownSchema.safeParse(catalog);
  const standard = SectionsSchema.safeParse(defaults);
  const here = SectionsSchema.safeParse(resolved);
  if (
    !sections.success ||
    !known.success ||
    !standard.success ||
    !here.success ||
    runs === null
  ) {
    const said = here.success
      ? undefined
      : await refused(command, root, settings);
    return unread(
      said === undefined
        ? `${command} did not answer for its rules and settings, so the rules in ${source.file} were not compared`
        : `${command} could not read its settings, so the rules in ${source.file} were not compared: ${said}`
    );
  }
  const input = {
    file: source.file,
    imported: sections.data,
    known: known.data,
    rules: source.rules,
    running: runs,
    settings: resolvedOver(standard.data, here.data),
    switchedOff: Object.entries(here.data)
      .filter(([, table]) => table.enabled === false)
      .map(([name]) => name),
  };
  // An option the engine renames is found by asking for it alone.
  const first = translate({ ...input, preset: input.settings });
  const renames = await renamed(command, first.leftover);
  const delta = ruleDelta({
    ...input,
    imported: await fitted(command, root, input, renames),
    renames,
  });
  const settled = new Set(source.settled);
  return {
    differences: delta.differences,
    file: source.file,
    notes: [
      ...delta.notes,
      ...source.notes.filter((note) => !settled.has(note)),
    ],
    ok: true,
    tool: TOOL,
  };
};
