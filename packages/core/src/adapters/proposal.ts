import path from "node:path";

import { z } from "zod";

import type { Inherited, MigrationSource } from "./adapter.ts";

/** A TOML file the tool shares with others, and the table that holds its settings. */
export interface SharedConfig {
  /** Root-relative, in order. The tool reads only the first that is there. */
  readonly files: readonly string[];
  readonly table: string;
}

/** What a first Ropes config is offered for one check a repository can use. */
export interface Proposal {
  /** A name for the source that is stable across releases. */
  readonly id: string;
  /** The Ropes config table that switches the check on. */
  readonly table: string;
  /** The check, as the end of "so Ropes runs ...". */
  readonly runs: string;
  /** The tool's own config files, root-relative, in the order it reads them. */
  readonly own: readonly string[];
  /** A shared file that configures the tool when it holds the tool's table. */
  readonly shared?: SharedConfig;
  /** Root-relative files that show the repository has files for the check. */
  readonly signs: readonly string[];
  /** The kept preset, offered when the repository has no config of its own. */
  readonly preset: {
    /** The preset's copy, root-relative. */
    readonly path: string;
    /** The tool's own config that builds on the copy, root-relative. */
    readonly root: string;
    /** Whether that config, as it reads now, already builds on the copy. */
    readonly builds: (text: string, root: string) => Promise<boolean>;
  };
}

const firstHere = async (
  root: string,
  files: readonly string[]
): Promise<string | undefined> => {
  const found = await Promise.all(
    files.map((file) => Bun.file(path.join(root, file)).exists())
  );
  return files.find((_, index) => found[index] === true);
};

const TomlTables = z.record(z.string(), z.unknown());

/** The shared file, when it is the one the tool reads and it holds the table. */
const sharedHere = async (
  root: string,
  { files, table }: SharedConfig
): Promise<string | undefined> => {
  const file = await firstHere(root, files);
  if (file === undefined) {
    return undefined;
  }
  try {
    const text = await Bun.file(path.join(root, file)).text();
    const parsed = TomlTables.parse(Bun.TOML.parse(text));
    return TomlTables.safeParse(parsed[table]).success ? file : undefined;
  } catch {
    // The tool cannot read it either, so it configures nothing.
    return undefined;
  }
};

/**
 * Whether a config the repository wrote already builds on the kept preset.
 * Only the config the preset's own check reads can, and that check decides.
 */
const buildsOn = async (
  root: string,
  file: string,
  preset: Proposal["preset"]
): Promise<boolean> =>
  file === preset.root &&
  (await preset.builds(await Bun.file(path.join(root, file)).text(), root));

const offered = (
  proposal: Proposal,
  from: string,
  why: string,
  preset: boolean
): Inherited => ({
  enables: [`${proposal.table}.enabled`],
  exclude: [],
  from,
  include: [],
  ...(preset ? { keeps: [proposal.preset.path, proposal.preset.root] } : {}),
  kinds: [],
  notes: [],
  tables: [
    `# ${why}`,
    `[${proposal.table}]`,
    "enabled = true",
    ...(preset ? ["preset = true"] : []),
    "",
  ],
});

/**
 * Offers the check's table to a first Ropes config. A repository with a
 * config of its own for the tool keeps it as it stands, so the first check
 * says what the repository's own setup says. A repository with files for the
 * check and no config gets the kept preset. Any other gets nothing.
 */
export const proposes = (proposal: Proposal): MigrationSource => ({
  id: proposal.id,
  inherits: async (root) => {
    const own = await firstHere(root, proposal.own);
    if (own !== undefined) {
      return (await buildsOn(root, own, proposal.preset))
        ? offered(
            proposal,
            own,
            `${own} builds on the preset Ropes keeps, so Ropes runs ${proposal.runs} and keeps the preset.`,
            true
          )
        : offered(
            proposal,
            own,
            `${own} is here, so Ropes runs ${proposal.runs} with it as it stands. Add \`preset = true\` to build on the shared preset.`,
            false
          );
    }
    const { shared } = proposal;
    const sharing =
      shared === undefined ? undefined : await sharedHere(root, shared);
    if (shared !== undefined && sharing !== undefined) {
      return offered(
        proposal,
        sharing,
        `${sharing} has a [${shared.table}] table, so Ropes runs ${proposal.runs} with it as it stands.`,
        false
      );
    }
    const sign = await firstHere(root, proposal.signs);
    return sign === undefined
      ? null
      : offered(
          proposal,
          sign,
          `${sign} is here and ${proposal.runs} has no config, so Ropes runs it with the shared preset.`,
          true
        );
  },
});
