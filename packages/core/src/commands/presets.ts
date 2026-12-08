import type { Adapter } from "../adapters/adapter.ts";
import { loadConfig } from "../config/load.ts";
import { discoverRoot } from "../config/root.ts";
import type { RepoRoot } from "../contracts/root.ts";
import { describeRootError } from "./errors.ts";
import type { CommandDeps } from "./prepare.ts";

/** A shared config Ropes ships, and the adapter that keeps its files. */
export interface Preset {
  readonly name: string;
  readonly adapter: string;
  readonly enabledBy: string;
  readonly files: readonly string[];
  /** True when the preset is off until the config switches it on. */
  readonly optIn: boolean;
}

/**
 * The presets in the registry. An adapter that keeps files needs no pinned
 * tool, so the list does not depend on the repository's pins.
 */
export const presetsOf = (adapters: readonly Adapter[]): readonly Preset[] =>
  adapters.flatMap(({ descriptor }) =>
    descriptor.preset === undefined
      ? []
      : [
          {
            adapter: descriptor.id,
            enabledBy: descriptor.enabledBy,
            files: descriptor.owns ?? [],
            name: descriptor.preset,
            optIn: descriptor.optIn === true,
          },
        ]
  );

/**
 * What `adopt` and `eject` can be asked for: every preset, and each adapter
 * that names settings a person can move without being one.
 */
export const movablesOf = (adapters: readonly Adapter[]): readonly Preset[] => [
  ...presetsOf(adapters),
  ...adapters.flatMap(({ descriptor }) =>
    descriptor.moves === undefined
      ? []
      : [
          {
            adapter: descriptor.id,
            enabledBy: descriptor.enabledBy,
            files: descriptor.moves.files,
            name: descriptor.moves.name,
            optIn: false,
          },
        ]
  ),
];

export type Located =
  | {
      readonly ok: true;
      readonly root: RepoRoot;
      readonly presets: readonly Preset[];
      /** See `movablesOf`. */
      readonly movables: readonly Preset[];
    }
  | { readonly ok: false; readonly error: string };

/** The root above `cwd`, and the presets this Ropes ships. */
export const locate = async (
  cwd: string,
  deps: CommandDeps
): Promise<Located> => {
  const found = await discoverRoot(cwd);
  if (!found.ok) {
    return { error: describeRootError(found.error), ok: false };
  }
  const config = await loadConfig(found.value.root);
  const tables = config.ok ? config.value.tools : {};
  const adapters = deps.adapters({}, tables);
  return {
    movables: movablesOf(adapters),
    ok: true,
    presets: presetsOf(adapters),
    root: found.value,
  };
};

/** The presets with these names, or the first name that is not one. */
export const pick = (
  presets: readonly Preset[],
  names: readonly string[]
):
  | { readonly ok: true; readonly presets: readonly Preset[] }
  | { readonly ok: false; readonly unknown: string } => {
  const unknown = names.find(
    (name) => !presets.some((preset) => preset.name === name)
  );
  if (unknown !== undefined) {
    return { ok: false, unknown };
  }
  return {
    ok: true,
    presets:
      names.length === 0
        ? presets
        : presets.filter((preset) => names.includes(preset.name)),
  };
};
