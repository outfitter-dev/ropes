import path from "node:path";

import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { CeilingsRecord } from "../contracts/baseline.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import type { RulesBaselineReport } from "../contracts/rules-report.ts";
import { activeMaxLinesOwner } from "../policy/resolve.ts";
import { retiredBy } from "../runner/baseline-keys.ts";
import { nextRecord } from "../runner/baseline-record.ts";
import type { NextRecord } from "../runner/baseline-record.ts";
import { runPlan } from "../runner/run.ts";
import { emitted } from "./baseline-emit.ts";
import { looseNotes, notesOf, totalOf } from "./baseline-notes.ts";
import { absentFrom, blocked, heldFrom } from "./baseline-paths.ts";
import { pathProblem, readBaseline } from "./baseline.ts";
import type { Operation, ReadRequest } from "./command.ts";
import { settleMaxLinesCeilings } from "./line-count.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps, Prepared } from "./prepare.ts";
import { toolIgnores } from "./tool-ignores.ts";

export interface RulesBaselineRequest extends ReadRequest {
  /** Let the record gain findings, rules and files it does not hold. */
  readonly acceptNew?: boolean;
  /** Write the record, which is otherwise only shown. */
  readonly yes?: boolean;
}

const unusable = (error: string): Operation<never> => ({ error, ok: false });

const CHANGED = "The record changed during the run. Run the command again.";

const unchangedRecord = (
  first: boolean,
  incomplete: boolean,
  accepted: number,
  lowered: number,
  droppedCount: number,
  moved: number
): boolean =>
  (!first || incomplete) &&
  accepted === 0 &&
  lowered === 0 &&
  droppedCount === 0 &&
  moved === 0;

const EMPTY: NextRecord = {
  accepted: 0,
  entries: {},
  lowered: 0,
  moved: 0,
  pending: [],
  silent: [],
  skipped: 0,
  unconfirmed: 0,
};

export interface Settled {
  readonly report: RulesBaselineReport;
  readonly reproject: boolean;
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

/** The same full selection for explicit recording and doctor upkeep. */
export const prepareBaseline = (
  request: RulesBaselineRequest,
  deps: CommandDeps,
  previewRoot?: string
) =>
  prepare(
    { ...request, paths: [] },
    deps,
    false,
    undefined,
    toolIgnores,
    previewRoot === undefined ? {} : { previewRoot }
  );

/** Upkeep never accepts new findings and only lowers confirmed counts. */
export const settleBaseline = async (
  request: RulesBaselineRequest,
  { adapters, config, plan, root }: Prepared,
  mode: "upkeep" | "record",
  previewRoot?: string
): Promise<Operation<Settled>> => {
  const upkeep = mode === "upkeep";
  const target = path.join(root.root, BASELINE_FILE);
  const refused = await blocked(root.root, target, config);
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
          acceptNew: !upkeep && request.acceptNew === true,
          ceilings: record?.ceilings,
          confirmedOnly: upkeep,
          gone: new Set(dropped),
          held,
          names: (file) => pathProblem(file) === undefined,
          retired: upkeep
            ? undefined
            : retiredBy(adapters.map(({ descriptor }) => descriptor)),
        });
  // A formatter can run on a file the size checker deliberately skipped.
  const checker = activeMaxLinesOwner(
    adapters.map(({ descriptor }) => descriptor),
    plan.batches
  )?.maxLines?.checker;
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
          step.adapter === checker &&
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
    allDropped.length,
    next.moved
  );
  const wrote = await emitted(target, next.entries, settledCeilings, {
    config,
    previewRoot,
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
        notes: [
          ...notesOf(result.steps, first),
          ...looseNotes(next, record?.ceilings),
        ],
        pending: next.pending,
        recorded: totalOf(next.entries),
        schemaVersion: SCHEMA_VERSION,
        silent: next.silent,
        unconfirmed: next.unconfirmed,
        written,
      },
      reproject: wrote.value.reproject,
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
  const prepared = await prepareBaseline(request, deps);
  if (!prepared.ok) {
    return prepared;
  }
  const ran = await settleBaseline(request, prepared.value, "record");
  return ran.ok ? { ok: true, value: ran.value.report } : ran;
};
