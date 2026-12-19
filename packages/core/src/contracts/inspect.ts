import { z } from "zod";

import { upgradeReadable } from "./legacy.ts";
import type { Plan } from "./plan.ts";
import type { Outcome, StepResult } from "./result.ts";
import { OutcomeSchema, StepResultSchema } from "./result.ts";
import { decodeResult, WirePlanSchema, WireResultSchema } from "./wire.ts";

export const RUN_STORE_SCHEMA_VERSION = 1 as const;

/**
 * Immutable out-of-tree run record stored under `$ROPES_STATE_HOME` /
 * `$XDG_STATE_HOME/ropes/runs/<worktree-hash>/<runId>.json`.
 * Never consulted to skip or qualify a later check run.
 */
export const StoredRunRecordSchema = z
  .object({
    recordedAt: z.string().min(1),
    // A run saved by an earlier readable schema stays inspectable.
    result: z.preprocess(upgradeReadable, WireResultSchema),
    root: z.string().min(1),
    runId: z.string().min(1),
    schemaVersion: z.literal(RUN_STORE_SCHEMA_VERSION),
    sequence: z.number().int().nonnegative(),
  })
  .readonly();
export type StoredRunRecord = z.infer<typeof StoredRunRecordSchema>;

export const RunListEntrySchema = z
  .object({
    findings: z.number().int().nonnegative(),
    incomplete: z.number().int().nonnegative(),
    outcome: OutcomeSchema,
    recordedAt: z.string().min(1),
    runId: z.string().min(1),
    selectedPaths: z.number().int().nonnegative(),
  })
  .readonly();
export type RunListEntry = z.infer<typeof RunListEntrySchema>;

export interface InspectFilter {
  readonly adapter?: string | undefined;
  readonly file?: string | undefined;
  readonly planOnly?: boolean | undefined;
  readonly rule?: string | undefined;
}

export interface InspectReport {
  readonly counts: {
    readonly findings: number;
    readonly incomplete: number;
    readonly paths: number;
    readonly steps: number;
  };
  readonly filter: InspectFilter;
  readonly notices?: readonly string[] | undefined;
  readonly outcome: Outcome;
  readonly plan?: Plan | undefined;
  readonly recordedAt: string;
  readonly root: string;
  readonly runId: string;
  readonly steps: readonly StepResult[];
}

export const InspectReportSchema = z
  .object({
    counts: z
      .object({
        findings: z.number().int().nonnegative(),
        incomplete: z.number().int().nonnegative(),
        paths: z.number().int().nonnegative(),
        steps: z.number().int().nonnegative(),
      })
      .readonly(),
    filter: z
      .object({
        adapter: z.string().min(1).optional(),
        file: z.string().min(1).optional(),
        planOnly: z.boolean().optional(),
        rule: z.string().min(1).optional(),
      })
      .readonly(),
    notices: z.array(z.string().min(1)).readonly().optional(),
    outcome: OutcomeSchema,
    plan: WirePlanSchema.optional(),
    recordedAt: z.string().min(1),
    root: z.string().min(1),
    runId: z.string().min(1),
    steps: z.array(StepResultSchema).readonly(),
  })
  .readonly();

const matchesFile = (candidate: string, query: string | undefined): boolean => {
  if (query === undefined) {
    return true;
  }
  const normalized = query
    .replaceAll("\\", "/")
    .replace(/^\.\//u, "")
    .replace(/\/+$/u, "");
  return candidate === normalized || candidate.startsWith(`${normalized}/`);
};

const matchesRule = (rule: string, query: string | undefined): boolean => {
  if (query === undefined) {
    return true;
  }
  return rule === query || rule.endsWith(`/${query}`);
};

const filterStep = (
  step: StepResult,
  filter: InspectFilter
): StepResult | null => {
  if (filter.adapter !== undefined && step.adapter !== filter.adapter) {
    return null;
  }
  if (!matchesFile(step.path, filter.file)) {
    return null;
  }
  if (filter.rule === undefined) {
    return step;
  }
  const matching = step.findings.filter((finding) =>
    matchesRule(finding.rule, filter.rule)
  );
  if (matching.length === 0) {
    return null;
  }
  return { ...step, findings: matching };
};

const slicePlan = (plan: Plan, filter: InspectFilter): Plan => {
  const paths = plan.paths
    .filter((entry) => matchesFile(entry.path, filter.file))
    .map((entry) =>
      filter.adapter === undefined
        ? entry
        : {
            ...entry,
            steps: entry.steps.filter(
              (step) => step.adapter === filter.adapter
            ),
          }
    )
    .filter((entry) => filter.adapter === undefined || entry.steps.length > 0);
  const keptPaths = new Set(paths.map((entry) => entry.path));
  const batches = plan.batches
    .filter(
      (batch) =>
        filter.adapter === undefined || batch.adapter === filter.adapter
    )
    .map((batch) => ({
      ...batch,
      paths: batch.paths.filter((file) => keptPaths.has(file)),
    }))
    .filter((batch) => batch.paths.length > 0);
  return { ...plan, batches, paths };
};

/** Pure slice projection over a saved run record for `rope inspect`. */
export const sliceRunReport = (
  record: StoredRunRecord,
  filter: InspectFilter
): InspectReport => {
  const decoded = decodeResult(record.result);
  const steps =
    filter.planOnly === true
      ? []
      : decoded.steps
          .map((step) => filterStep(step, filter))
          .filter((step): step is StepResult => step !== null);
  const plan =
    filter.planOnly === true ? slicePlan(decoded.plan, filter) : undefined;
  const findings = steps.reduce((sum, step) => sum + step.findings.length, 0);
  const incomplete = steps.filter(
    (step) => step.status === "incomplete"
  ).length;
  const matchedPaths =
    plan === undefined
      ? new Set(steps.map((step) => step.path)).size
      : plan.paths.length;
  return {
    counts: {
      findings,
      incomplete,
      paths: matchedPaths,
      steps: steps.length,
    },
    filter,
    ...(decoded.notices === undefined ? {} : { notices: decoded.notices }),
    outcome: decoded.outcome,
    ...(plan === undefined ? {} : { plan }),
    recordedAt: record.recordedAt,
    root: record.root,
    runId: record.runId,
    steps,
  };
};
