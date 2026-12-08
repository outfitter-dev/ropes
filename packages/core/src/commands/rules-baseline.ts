import path from "node:path";

import { BASELINE_FILE, BASELINE_VERSION } from "../contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import type { RulesBaselineReport } from "../contracts/rules-report.ts";
import { unifiedDiff } from "../render/diff.ts";
import { nextRecord } from "../runner/baseline-record.ts";
import type { NextRecord } from "../runner/baseline-record.ts";
import { runPlan } from "../runner/run.ts";
import { absentFrom, blocked, heldFrom } from "./baseline-paths.ts";
import { pathProblem, readBaseline } from "./baseline.ts";
import type { Operation, ReadRequest } from "./command.ts";
import { settleMaxLinesCeilings } from "./line-count.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps } from "./prepare.ts";
import { toolIgnores } from "./tool-ignores.ts";

export interface RulesBaselineRequest extends ReadRequest {
  /** Let the record gain findings, rules and files it does not hold. */
  readonly acceptNew?: boolean;
  /** Write the record, which is otherwise only shown. */
  readonly yes?: boolean;
}

const unusable = (error: string): Operation<never> => ({ error, ok: false });

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const looseNotes = (next: NextRecord): string[] => [
  ...(next.unconfirmed === 0
    ? []
    : [
        `${plural(next.unconfirmed, "finding taken out belongs", "findings taken out belong")} to rules Ropes does not ship. For those Ropes knows only that the tool reported fewer findings, and a rule that stopped applying to a file looks the same as a fix.`,
      ]),
  ...next.silent.map(
    (rule) =>
      `${rule} was recorded in several files and now reports nothing anywhere. If its scope or the tool's config changed, the findings are still there, and they block again once the rule sees those files.`
  ),
];

const notesOf = (steps: readonly StepResult[], first: boolean): string[] => {
  const unfinished = steps.filter(
    (step) => step.status === "incomplete"
  ).length;
  const beyond = steps
    .flatMap((step) => step.findings)
    .filter(
      (finding) =>
        finding.enforcement?.level !== "advisory" &&
        (!toolOwned(finding.rule) || pathProblem(finding.path) !== undefined)
    ).length;
  return [
    ...(unfinished === 0
      ? []
      : [
          `${plural(unfinished, "step", "steps")} could not run, so the run is incomplete. ${first ? "A first record needs every check to run, so none is written." : "A count is not lowered for a check that did not run."} \`rope check\` says which.`,
        ]),
    ...(beyond === 0
      ? []
      : [
          `${plural(beyond, "blocking finding is", "blocking findings are")} of a kind or in a file a record cannot name, so \`rope check\` still reports ${beyond === 1 ? "it" : "them"}.`,
        ]),
  ];
};

const totalOf = (
  entries: Record<string, Recorded>
): RulesBaselineReport["recorded"] => ({
  files: Object.keys(entries).length,
  findings: Object.values(entries)
    .flatMap((rules) => Object.values(rules))
    .reduce((sum, count) => sum + count, 0),
});

const CHANGED = "The record changed during the run. Run the command again.";

const unchangedRecord = (
  first: boolean,
  incomplete: boolean,
  accepted: number,
  lowered: number,
  droppedCount: number
): boolean =>
  (!first || incomplete) &&
  accepted === 0 &&
  lowered === 0 &&
  droppedCount === 0;

const EMPTY: NextRecord = {
  accepted: 0,
  entries: {},
  lowered: 0,
  pending: [],
  silent: [],
  skipped: 0,
  unconfirmed: 0,
};

/** The change to the record as a diff, written when `write` asks. */
const emit = async (
  target: string,
  entries: Record<string, Recorded>,
  ceilings: CeilingsRecord | undefined,
  write: boolean
): Promise<{ diff: string; written: boolean }> => {
  const handle = Bun.file(target);
  const before = (await handle.exists()) ? await handle.text() : "";
  const body =
    ceilings === undefined
      ? { entries, version: BASELINE_VERSION }
      : { ceilings, entries, version: BASELINE_VERSION };
  const text = `${JSON.stringify(body, null, 2)}\n`;
  if (write) {
    await Bun.write(target, text);
  }
  return { diff: unifiedDiff(BASELINE_FILE, before, text), written: write };
};

/** `emit`, with a file that cannot be read or written as a refusal. */
const emitted = async (
  target: string,
  entries: Record<string, Recorded>,
  ceilings: CeilingsRecord | undefined,
  on: { readonly same: boolean; readonly write: boolean }
): Promise<Operation<{ diff: string; written: boolean }>> => {
  if (on.same) {
    return { ok: true, value: { diff: "", written: false } };
  }
  try {
    return { ok: true, value: await emit(target, entries, ceilings, on.write) };
  } catch (error) {
    return unusable(
      `${BASELINE_FILE} could not be read or written. ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

export interface Settled {
  readonly report: RulesBaselineReport;
  /** Lowerings left alone because nothing confirms them. */
  readonly skipped: number;
}

const settleRecordCeilings = async (
  root: string,
  ceilings: CeilingsRecord | undefined,
  maxLines: Parameters<typeof settleMaxLinesCeilings>[2],
  shouldLower: boolean,
  eligible: ReadonlySet<string>
) => {
  if (!shouldLower) {
    return { ceilings, dropped: [], lowered: 0 };
  }
  const ceilingKeys = Object.keys(ceilings?.["max-lines"] ?? {});
  const heldCeilings = await heldFrom(root, ceilingKeys);
  return await settleMaxLinesCeilings(
    root,
    ceilings,
    maxLines,
    heldCeilings,
    eligible
  );
};

/**
 * The run behind `rope rules baseline`. With `upkeep`, it is the part
 * `doctor --fix` may do: it needs a record to exist, adds nothing, and
 * lowers a count only under a rule the plan shows ran.
 */
export const settleBaseline = async (
  request: RulesBaselineRequest,
  deps: CommandDeps,
  upkeep: boolean
): Promise<Operation<Settled | undefined>> => {
  const prepared = await prepare(
    { ...request, paths: [] },
    deps,
    false,
    undefined,
    toolIgnores
  );
  if (!prepared.ok) {
    return prepared;
  }
  const { adapters, plan, root } = prepared.value;
  if (upkeep && plan.baseline === undefined) {
    return { ok: true, value: undefined };
  }
  const target = path.join(root.root, BASELINE_FILE);
  const refused = await blocked(root.root, target, prepared.value.config);
  if (refused !== undefined) {
    return unusable(refused);
  }
  const result = await runPlan(plan, adapters, { mode: "check" });
  const current = await readBaseline(root.root);
  if (!current.ok) {
    return current;
  }
  const record = current.value;
  if (record?.sha256 !== plan.baseline?.sha256) {
    return unusable(CHANGED);
  }
  const { dropped, held } = await absentFrom(
    root.root,
    [...(record?.entries.keys() ?? [])],
    new Set(plan.paths.map((entry) => entry.path))
  );
  const incomplete = result.outcome === "incomplete";
  const first = record === undefined;
  // A first record takes every finding, so it needs every check to have run.
  const next =
    incomplete && first
      ? EMPTY
      : nextRecord(plan, result.steps, record?.entries, {
          acceptNew: request.acceptNew === true,
          confirmedOnly: upkeep,
          gone: new Set(dropped),
          held,
          names: (file) => pathProblem(file) === undefined,
        });
  const setupAdapters = new Set(
    adapters
      .filter(({ descriptor }) => descriptor.setup === true)
      .map(({ descriptor }) => descriptor.id)
  );
  const syntaxBroken = new Set(
    result.steps
      .filter((step) =>
        step.findings.some(
          (finding) => finding.rule === "syntax" || finding.rule === "unparsed"
        )
      )
      .map((step) => step.path)
  );
  const eligibleCeilings = new Set(
    result.steps
      .filter(
        (step) =>
          !setupAdapters.has(step.adapter) &&
          step.status !== "incomplete" &&
          !syntaxBroken.has(step.path)
      )
      .map((step) => step.path)
  );
  const settledCeilings = await settleRecordCeilings(
    root.root,
    record?.ceilings,
    plan.maxLines,
    upkeep && !incomplete,
    eligibleCeilings
  );
  const allDropped = [
    ...new Set([...dropped, ...settledCeilings.dropped]),
  ].toSorted();
  const totalLowered = next.lowered + settledCeilings.lowered;
  const same = unchangedRecord(
    first,
    incomplete,
    next.accepted,
    totalLowered,
    allDropped.length
  );
  const wrote = await emitted(target, next.entries, settledCeilings.ceilings, {
    same,
    write: request.yes === true,
  });
  if (!wrote.ok) {
    return wrote;
  }
  const { diff, written } = wrote.value;
  return {
    ok: true,
    value: {
      report: {
        accepted: next.accepted,
        action: "baseline",
        diff,
        dropped: allDropped,
        file: BASELINE_FILE,
        incomplete,
        lowered: totalLowered,
        notes: [...notesOf(result.steps, first), ...looseNotes(next)],
        pending: next.pending,
        recorded: totalOf(next.entries),
        schemaVersion: SCHEMA_VERSION,
        silent: next.silent,
        unconfirmed: next.unconfirmed,
        written,
      },
      skipped: next.skipped,
    },
  };
};

/**
 * `rope rules baseline` records the findings a whole-repository check
 * reports and policy would block, so that only new ones block afterwards.
 * It only shows the change, and writes it with `--yes`. Once a record
 * exists it only comes down, unless `--accept-new` asks for more. The
 * record is the only file it writes.
 */
export const recordBaseline = async (
  request: RulesBaselineRequest,
  deps: CommandDeps
): Promise<Operation<RulesBaselineReport>> => {
  const ran = await settleBaseline(request, deps, false);
  if (!ran.ok) {
    return ran;
  }
  return ran.value === undefined
    ? unusable("There is no record to settle.")
    : { ok: true, value: ran.value.report };
};
