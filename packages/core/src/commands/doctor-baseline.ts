import path from "node:path";

import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { BaselineUpkeep } from "../contracts/doctor.ts";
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

/** Recorded files that are gone, found without running a check. */
const report = async (root: string): Promise<BaselineUpkeep | undefined> => {
  const current = await readBaseline(root);
  if (!current.ok || current.value === undefined) {
    return undefined;
  }
  const recorded = [...current.value.entries.keys()];
  const there = await Promise.all(
    recorded.map((file) => Bun.file(path.join(root, file)).exists())
  );
  return {
    ...NOTHING,
    dropped: recorded.filter((_, index) => there[index] !== true),
  };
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
