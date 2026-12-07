import type { RuleDifference } from "../../../replaced.ts";
import type { Rules } from "./source.ts";
import { lookup } from "./stated.ts";
import type { KnownRule } from "./stated.ts";
import { presetValue, translate } from "./translate.ts";
import type { Renames, Sections } from "./translate.ts";

const GLOBAL = "global";

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/**
 * What the engine resolves for each rule: its own defaults, with what the
 * repository's config states over them. The lists of rules are the
 * resolved ones, since a default there says nothing about this repository.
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
  return merged;
};

export interface Delta {
  readonly differences: readonly RuleDifference[];
  readonly notes: readonly string[];
}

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
}): Delta => {
  const { file, settings } = input;
  const idOf = lookup(input.known);
  const ids = (names: unknown): string[] =>
    strings(names).map((name) => idOf(name) ?? name);
  const translated = translate({ ...input, preset: settings });
  const global = settings[GLOBAL] ?? {};
  const offHere = new Set([
    ...ids(global.disable),
    ...ids(global["extend-disable"]),
  ]);
  const named = ids(global.enable);
  // The engine spells a list of every rule as one name.
  const namesOnly =
    named.length > 0 && !named.some((name) => name.toLowerCase() === "all");
  const added = new Set([...named, ...ids(global["extend-enable"])]);
  // A rule the engine ships switched off runs only when it is asked for.
  const optedOut = (id: string): boolean =>
    settings[id]?.enabled === false && !added.has(id);
  const runsHere = (id: string): boolean =>
    !offHere.has(id) && !optedOut(id) && (!namesOnly || added.has(id));
  const allowlist = input.rules.default === false;
  const oldOff = new Set(translated.off);
  const oldOn = new Set(translated.on);
  const ranBefore = (id: string): boolean =>
    allowlist ? oldOn.has(id) : !oldOff.has(id);

  const states: RuleDifference[] = [
    ...translated.off
      .filter((id) => !oldOn.has(id) && runsHere(id))
      .map((rule) => ({
        kind: "state" as const,
        replaced: "off" as const,
        ropes: "on" as const,
        rule,
      })),
    ...translated.on
      .filter((id) => !runsHere(id))
      .map((rule) => ({
        kind: "state" as const,
        replaced: "on" as const,
        ropes: "off" as const,
        rule,
      })),
    ...(allowlist ? [] : [...offHere])
      .filter((id) => !oldOff.has(id) && !oldOn.has(id))
      .map((rule) => ({
        kind: "state" as const,
        replaced: "unstated" as const,
        ropes: "off" as const,
        rule,
      })),
  ];
  const options: RuleDifference[] = Object.entries(translated.sections)
    .filter(([id]) => id !== GLOBAL && ranBefore(id) && runsHere(id))
    .flatMap(([rule, table]) =>
      Object.entries(table).map(([option, replaced]) => {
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
      ...(namesOnly
        ? [
            "The `enable` list of the config here names the only rules that run. Rules it leaves out that the old config does not name are not listed.",
          ]
        : []),
      ...translated.notes,
    ],
  };
};
