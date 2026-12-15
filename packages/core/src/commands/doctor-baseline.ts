import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { BaselineUpkeep } from "../contracts/doctor.ts";
import type { FixReport } from "../contracts/fix.ts";
import { absentFrom, strayBaseline } from "./baseline-paths.ts";
import { readBaseline } from "./baseline.ts";
import type { Operation } from "./command.ts";
import { combinedRepairs, writePlan } from "./fix.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps, Prepared } from "./prepare.ts";
import { prepareBaseline, settleBaseline } from "./rules-baseline.ts";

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
const baselineUpkeep = async (
  root: string,
  on: {
    readonly dryRun: boolean;
    readonly previewRoot?: string;
    readonly fix: boolean;
    readonly strict: boolean;
  },
  deps: CommandDeps
): Promise<BaselineUpkeep | undefined> => {
  const astray = await strayBaseline(root);
  if (astray !== undefined) {
    return { ...NOTHING, problem: astray };
  }
  if (!on.fix) {
    return await report(root);
  }
  const request = { cwd: root, paths: [], strict: on.strict, yes: !on.dryRun };
  const prepared = await prepareBaseline(request, deps, on.previewRoot);
  if (!prepared.ok) {
    return { ...NOTHING, problem: prepared.error };
  }
  if (prepared.value.plan.baseline === undefined) {
    return undefined;
  }
  const ran = await settleBaseline(request, prepared.value, "upkeep");
  if (!ran.ok) {
    return { ...NOTHING, problem: ran.error };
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

/** Reuse the one whole-workspace observation made against the repaired copy. */
export const doctorBaseline = (
  setup: Prepared,
  on: {
    readonly dryRun: boolean;
    readonly fix: boolean;
    readonly strict: boolean;
  },
  deps: CommandDeps
) => {
  const { root } = setup.root;
  let observed: Promise<BaselineUpkeep | undefined> | undefined;
  return {
    preview: {
      inspect: async (copy: string, changed: boolean) => {
        // A current setup can still need a new projection after a source file shrinks.
        if (!changed && (setup.plan.maxLines?.ceilings.length ?? 0) === 0) {
          return false;
        }
        observed = baselineUpkeep(root, { ...on, previewRoot: copy }, deps);
        const record = await observed;
        return (
          setup.plan.maxLines !== undefined &&
          record !== undefined &&
          record.diff !== ""
        );
      },
      prepare: () => prepare({ cwd: root, paths: [], strict: on.strict }, deps),
    },
    result: () => observed ?? baselineUpkeep(root, on, deps),
  };
};

export const refreshAfterBaseline = async (
  setup: Prepared,
  first: FixReport,
  baseline: BaselineUpkeep | undefined
): Promise<Operation<FixReport>> => {
  if (first.dryRun || baseline?.written !== true) {
    return { ok: true, value: first };
  }
  const refreshed = await writePlan(setup, {
    dryRun: false,
    mode: "doctor",
  });
  if (!refreshed.ok) {
    return refreshed;
  }
  return {
    ok: true,
    value: combinedRepairs(first, refreshed.value),
  };
};
