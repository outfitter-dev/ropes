import type { ReplacedRules } from "../../../replaced.ts";
import { resolvedOver, ruleDelta } from "./rule-delta.ts";
import {
  ask,
  imported,
  KnownSchema,
  renamed,
  SectionsSchema,
} from "./rules.ts";
import { findSource } from "./source.ts";
import { translate } from "./translate.ts";

const TOOL = "markdownlint";
const COMMAND = "rumdl";

const unread = (reason: string): ReplacedRules => ({
  ok: false,
  reason,
  tool: TOOL,
});

/**
 * How the old Markdown linter's rules differ from the ones the engine
 * resolves from the root. The old config is read as data, and a config that
 * is a script is not read at all. The engine is asked for its translation of
 * that config, its catalog and its settings. Nothing runs the old linter.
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
  const [translation, catalog, defaults, resolved] = await Promise.all([
    imported(command, source.rules),
    ask(command, ["rule", "--output-format", "json"]),
    ask(command, [...settings, "--defaults"], root),
    ask(command, settings, root),
  ]);
  const sections = SectionsSchema.safeParse(translation);
  const known = KnownSchema.safeParse(catalog);
  const standard = SectionsSchema.safeParse(defaults);
  const here = SectionsSchema.safeParse(resolved);
  if (
    !sections.success ||
    !known.success ||
    !standard.success ||
    !here.success
  ) {
    return unread(
      `${command} did not answer for its rules and settings, so the rules in ${source.file} were not compared`
    );
  }
  const input = {
    file: source.file,
    imported: sections.data,
    known: known.data,
    rules: source.rules,
    settings: resolvedOver(standard.data, here.data),
  };
  // An option the engine renames is found by asking for it alone.
  const first = translate({ ...input, preset: input.settings });
  const delta = ruleDelta(
    first.leftover.length > 0
      ? { ...input, renames: await renamed(command, first.leftover) }
      : input
  );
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
