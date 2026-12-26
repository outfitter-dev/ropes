import type { Adapter, Covered } from "./adapter.ts";

/**
 * Folders of rules an adapter found named in its engine's own project
 * config, with the root-relative file and the key that name them.
 */
export interface FoundRules {
  readonly file: string;
  readonly key: string;
  readonly folders: readonly string[];
}

/** An adapter once it has read what the repository says to its engine. */
export type Settled =
  | { readonly ok: true; readonly adapter: Adapter }
  | { readonly ok: false; readonly message: string };

/**
 * One bound engine for each named project. Two projects under one adapter
 * stay apart: each has its own descriptor project and its own steps.
 */
export type SettledProjects =
  | { readonly ok: true; readonly adapters: readonly Adapter[] }
  | { readonly ok: false; readonly message: string };

/** Inputs of the configured projects, before and after setup repair. */
export interface ConfiguredProject {
  /** The projects the config names, for a run that leaves them out. */
  readonly named: readonly string[];
  /** Known even if the current setup is broken. */
  readonly prerequisites: readonly string[];
  /** Additional local paths to copy before validating the repaired project. */
  readonly preview: (
    root: string,
    present: readonly string[]
  ) => Promise<Covered>;
  readonly resolve: (
    root: string,
    present: readonly string[],
    checkout: string
  ) => Promise<SettledProjects>;
}
