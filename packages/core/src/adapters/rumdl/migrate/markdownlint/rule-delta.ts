import type { RuleDifference } from "../../../replaced.ts";
import type { Rules } from "./source.ts";
import { isTable, lookup } from "./stated.ts";
import type { KnownRule } from "./stated.ts";
import { presetValue, translate } from "./translate.ts";
import type { Renames, Sections } from "./translate.ts";

const GLOBAL = "global";
/** A rule's own switch, which is its state and no option of it. */
const SWITCH = "enabled";

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/** The rule whose limit the engine reads from the shared one. */
const LINES = "MD013";
const LIMIT = "line-length";

/**
 * What the engine resolves for each rule: its own defaults, with what the
 * repository's config states over them. The lists of rules are the
 * resolved ones, since a default there says nothing about this repository.
 * The engine takes the line limit from the shared setting unless the rule
 * states another, so the rule's limit here is the one the engine uses.
 */
export const resolvedOver = (
  defaults: Sections,
  resolved: Sections
): Sections => {
  const merged: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const name of new Set([
    ...Object.keys(defaults),
    ...Object.keys(resolved),
  ])) {
    merged[name] =
      name === GLOBAL
        ? { ...resolved[name] }
        : { ...defaults[name], ...resolved[name] };
  }
  const shared = resolved[GLOBAL]?.[LIMIT];
  const own = merged[LINES]?.[LIMIT];
  if (shared !== undefined && own === defaults[LINES]?.[LIMIT]) {
    merged[LINES] = { ...merged[LINES], [LIMIT]: shared };
  }
  return merged;
};

export interface Delta {
  readonly differences: readonly RuleDifference[];
  readonly notes: readonly string[];
}

const everything = (names: unknown): boolean =>
  strings(names).some((name) => name.toLowerCase() === "all");

/**
 * Whether each rule the old config names is on there. The last entry for a
 * rule counts. A rule is off when its entry is `false`, or a table whose
 * `enabled` is `false`.
 */
const oldStates = (
  rules: Rules,
  idOf: (name: string) => string | undefined
): Map<string, boolean> => {
  const states = new Map<string, boolean>();
  for (const [name, value] of Object.entries(rules)) {
    const id = idOf(name);
    if (id !== undefined) {
      states.set(
        id,
        !(value === false || (isTable(value) && value.enabled === false))
      );
    }
  }
  return states;
};

/**
 * Sets what the old config says about each rule beside what the engine
 * resolves here. A rule both run is compared option by option, on the
 * options the old config stated. A rule only one runs is named once, and
 * its options are left out.
 */
export const ruleDelta = (input: {
  /** The old config, for messages. */
  readonly file: string;
  readonly rules: Rules;
  /** The engine's own translation of `rules`. */
  readonly imported: Sections;
  readonly known: readonly KnownRule[];
  readonly renames?: Renames;
  /** What the engine resolves here, from `resolvedOver`. */
  readonly settings: Sections;
  /** The IDs of the rules the engine runs here, as it lists them. */
  readonly running: ReadonlySet<string>;
  /** Rules the config here switches off one at a time, by any name. */
  readonly switchedOff?: readonly string[];
}): Delta => {
  const { file, running, settings } = input;
  const idOf = lookup(input.known);
  const translated = translate({ ...input, preset: settings });
  const global = settings[GLOBAL] ?? {};
  const offHere = new Set(
    [
      ...strings(global.disable),
      ...strings(global["extend-disable"]),
      ...(input.switchedOff ?? []),
    ].flatMap((name) => idOf(name) ?? [])
  );
  // The config here names the few rules that run, or none.
  const narrowed =
    running.size === 0 ||
    everything(global.disable) ||
    everything(global["extend-disable"]) ||
    (strings(global.enable).length > 0 && !everything(global.enable));
  const allowlist = input.rules.default === false;
  const old = oldStates(input.rules, idOf);
  const row = (
    rule: string,
    replaced: "off" | "on" | "unstated"
  ): RuleDifference => ({
    kind: "state",
    replaced,
    ropes: running.has(rule) ? "on" : "off",
    rule,
  });

  const states: RuleDifference[] = [
    ...[...old]
      .filter(([id, on]) => on !== running.has(id))
      .map(([id, on]) => row(id, on ? "on" : "off")),
    ...(allowlist ? [] : [...offHere])
      .filter((id) => !old.has(id) && !running.has(id))
      .map((id) => row(id, "unstated")),
  ];
  const options: RuleDifference[] = Object.entries(translated.sections)
    .filter(([id]) => old.get(id) === true && running.has(id))
    .flatMap(([rule, table]) =>
      Object.entries(table)
        .filter(([option]) => option !== SWITCH)
        .map(([option, replaced]) => {
          const ropes = presetValue(settings, rule, option);
          return {
            kind: "option" as const,
            option,
            replaced,
            rule,
            ...(ropes === undefined ? {} : { ropes }),
          };
        })
    );
  const differences = [...states, ...options].toSorted(
    (left, right) =>
      left.rule.localeCompare(right.rule) || left.kind.localeCompare(right.kind)
  );
  return {
    differences,
    notes: [
      ...(allowlist
        ? [
            `\`default\` is false in ${file}, so the old linter runs only the rules it names. Rules it leaves out and the config here leaves on are not listed.`,
          ]
        : []),
      ...(narrowed
        ? [
            "The config here switches off every rule but the ones it names. Rules that are off here and that the old config does not name are not listed.",
          ]
        : []),
      ...translated.notes,
    ],
  };
};
