import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { BaselineUpkeep } from "../contracts/doctor.ts";
import { movedNotes } from "./baseline-notes.ts";
import { absentFrom, strayBaseline } from "./baseline-paths.ts";
import { readBaseline } from "./baseline.ts";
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

interface Observation {
  readonly baseline: BaselineUpkeep | undefined;
  readonly reproject?: boolean;
}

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
    readonly preview?: { readonly root: string; readonly changed: boolean };
    readonly fix: boolean;
    readonly strict: boolean;
  },
  deps: CommandDeps
): Promise<Observation> => {
  const astray = await strayBaseline(root);
  if (astray !== undefined) {
    return { baseline: { ...NOTHING, problem: astray } };
  }
  if (!on.fix) {
    return { baseline: await report(root) };
  }
  const request = { cwd: root, paths: [], strict: on.strict, yes: !on.dryRun };
  // A current setup can read local inputs that Git ignores. Use the copy
  // for checks only if it holds a repair the checkout does not have yet.
  const prepared = await prepareBaseline(
    request,
    deps,
    on.preview?.changed === true ? on.preview.root : undefined
  );
  if (!prepared.ok) {
    return { baseline: { ...NOTHING, problem: prepared.error } };
  }
  if (prepared.value.plan.baseline === undefined) {
    return { baseline: undefined };
  }
  // New limits always belong in the copy during a dry run, even when the
  // tools read unchanged setup from the original checkout.
  const ran = await settleBaseline(
    request,
    prepared.value,
    "upkeep",
    on.preview?.root
  );
  if (!ran.ok) {
    return { baseline: { ...NOTHING, problem: ran.error } };
  }
  const { moved, report: settled, skipped } = ran.value;
  return {
    baseline: {
      checked: true,
      diff: settled.diff,
      dropped: [...settled.dropped],
      file: settled.file,
      incomplete: settled.incomplete,
      lowered: settled.lowered,
      notes: [
        ...movedNotes(moved),
        ...(settled.incomplete
          ? [
              "A step could not run, so no count is lowered for it. `rope check` says which.",
            ]
          : []),
      ],
      skipped,
      written: settled.written,
    },
    reproject: ran.value.reproject,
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
  let observed: Observation | undefined;
  return {
    afterSetup: {
      inspect: async (copy: string | undefined, changed: boolean) => {
        observed = await baselineUpkeep(
          root,
          copy === undefined ? on : { ...on, preview: { changed, root: copy } },
          deps
        );
        return observed.reproject === true;
      },
      prepare: () => prepare({ cwd: root, paths: [], strict: on.strict }, deps),
    },
    result: async () => {
      const record = observed ?? (await baselineUpkeep(root, on, deps));
      return record.baseline;
    },
  };
};
