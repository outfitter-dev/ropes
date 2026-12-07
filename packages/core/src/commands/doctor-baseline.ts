import { lstat } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { BaselineUpkeep } from "../contracts/doctor.ts";
import { absentFrom } from "./baseline-paths.ts";
import { readBaseline } from "./baseline.ts";
import type { CommandDeps } from "./prepare.ts";
import { settleBaseline } from "./rules-baseline.ts";

const NOTHING = {
  checked: false,
  diff: "",
  dropped: [],
  file: BASELINE_FILE,
  incomplete: false,
  lowered: 0,
  notes: [],
  skipped: 0,
  written: false,
} satisfies BaselineUpkeep;

/**
 * Something at the record's path that is no record: a folder, or a link
 * that leads to no file. The reader sees no file there, so `check` would run
 * as if nothing were recorded.
 */
const stray = async (root: string): Promise<BaselineUpkeep | undefined> => {
  const found = await lstat(path.join(root, BASELINE_FILE)).catch(() => null);
  if (found === null || found.isFile()) {
    return undefined;
  }
  if (await Bun.file(path.join(root, BASELINE_FILE)).exists()) {
    return undefined;
  }
  return {
    ...NOTHING,
    problem: `${BASELINE_FILE} is ${found.isSymbolicLink() ? "a link that leads to no file" : "not a file"}, so no record is read.`,
  };
};

/** Recorded files that are gone, found without running a check. */
const report = async (root: string): Promise<BaselineUpkeep | undefined> => {
  const current = await readBaseline(root);
  if (!current.ok || current.value === undefined) {
    return undefined;
  }
  const recorded = [...current.value.entries.keys()];
  const { dropped } = await absentFrom(root, recorded, new Set());
  return { ...NOTHING, dropped };
};

/**
 * What `doctor` does about the record of unfixed findings, when there is
 * one. A plain `doctor` runs no check. `--fix` checks the whole repository
 * and lowers the counts the plan confirms, and nothing else: it never adds
 * a finding, and it leaves a count under a rule Ropes does not ship to
 * `rope rules baseline`, where a person sees the change first.
 */
export const baselineUpkeep = async (
  root: string,
  on: {
    readonly dryRun: boolean;
    readonly fix: boolean;
    readonly strict: boolean;
  },
  deps: CommandDeps
): Promise<BaselineUpkeep | undefined> => {
  const astray = await stray(root);
  if (astray !== undefined) {
    return astray;
  }
  if (!on.fix) {
    return await report(root);
  }
  const ran = await settleBaseline(
    { cwd: root, paths: [], strict: on.strict, yes: !on.dryRun },
    deps,
    true
  );
  if (!ran.ok) {
    return { ...NOTHING, problem: ran.error };
  }
  if (ran.value === undefined) {
    return undefined;
  }
  const { report: settled, skipped } = ran.value;
  return {
    checked: true,
    diff: settled.diff,
    dropped: [...settled.dropped],
    file: settled.file,
    incomplete: settled.incomplete,
    lowered: settled.lowered,
    notes: settled.incomplete
      ? [
          "A step could not run, so no count is lowered for it. `rope check` says which.",
        ]
      : [],
    skipped,
    written: settled.written,
  };
};
