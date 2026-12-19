import { exec } from "../../../exec.ts";
import type { AllowedCode, RanCode, ReplacedRules } from "../../../replaced.ts";
import { knows, running } from "./asked.ts";
import { hasLeave } from "./authorization.ts";
import { allowWith } from "./refusals.ts";
import { resolvedOver, ruleDelta } from "./rule-delta.ts";
import {
  ask,
  imported,
  KnownSchema,
  renamed,
  SectionsSchema,
} from "./rules.ts";
import { scriptReader } from "./script.ts";
import { findSource } from "./source.ts";
import type { Rules } from "./source.ts";
import { lookup, stated } from "./stated.ts";
import type { KnownRule } from "./stated.ts";
import { translate } from "./translate.ts";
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
 * importer copies an option it does not have, drops some it does, and
 * writes one under the name of another. So the engine is asked by name for
 * each option the old config states. One it does not have is taken out,
 * and is then reported as having no equivalent. One it has is kept under
 * its own name, and is no rename.
 */
const fitted = async (
  command: string,
  root: string,
  input: {
    readonly imported: Sections;
    readonly known: readonly KnownRule[];
    readonly rules: Rules;
  },
  found: Renames
): Promise<{ readonly imported: Sections; readonly renames: Renames }> => {
  const idOf = lookup(input.known);
  const asked = [...stated(input.rules, idOf).options].flatMap(([id, keys]) =>
    [...keys]
      .filter(([key]) => key !== "enabled")
      .map(([key, old]) => ({ id, key, value: old.value }))
  );
  const answers = await Promise.all(
    asked.map((one) => knows(command, root, one.id, one.key))
  );
  const renames = new Map(found);
  const sections: Record<string, Readonly<Record<string, unknown>>> = {
    ...input.imported,
  };
  for (const [index, { id, key, value }] of asked.entries()) {
    const name = Object.keys(sections).find((each) => idOf(each) === id) ?? id;
    const { [key]: carried, ...rest } = sections[name] ?? {};
    if (answers[index] === true) {
      renames.delete(`${id}.${key}`);
      sections[name] = { ...rest, [key]: carried ?? value };
    } else if (carried !== undefined && !renames.has(`${id}.${key}`)) {
      sections[name] = rest;
    }
  }
  return { imported: sections, renames };
};

/**
 * How the old Markdown linter's rules differ from the ones the engine
 * resolves from the root. The old config is read as data. The engine is asked for its translation of
 * that config, its catalog, its settings and the rules it runs. Nothing runs
 * the old linter, and the engine is handed no file.
 */
const read = async (
  root: string,
  command: string,
  allowed: AllowedCode,
  ran: RanCode[]
): Promise<ReplacedRules | null> => {
  const access = hasLeave(allowed, "config")
    ? scriptReader(ran, allowed)
    : undefined;
  const source = await findSource(root, access?.read);
  const denied = access?.refusal();
  if (denied !== undefined) {
    return unread(denied);
  }
  if (source.kind === "none") {
    return null;
  }
  if (source.kind === "blocked") {
    return unread(
      source.script === undefined
        ? source.message
        : `${source.script} is a script, and a comparison does not run it. ${allowWith("config")}`
    );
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
  const fit = await fitted(
    command,
    root,
    input,
    await renamed(command, first.leftover)
  );
  const delta = ruleDelta({ ...input, ...fit });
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

/**
 * How the old Markdown linter's rules differ from the ones the engine
 * resolves from the root. A config that is a script is read, by running it,
 * only when `allowed` has `config`, and is then named in what ran.
 */
export const oldRules = async (
  root: string,
  command = COMMAND,
  allowed: AllowedCode = new Set()
): Promise<ReplacedRules | null> => {
  const ran: RanCode[] = [];
  const rules = await read(root, command, allowed, ran);
  return rules === null || ran.length === 0 ? rules : { ...rules, ran };
};
