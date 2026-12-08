import { z } from "zod";

import { ProvenanceSchema, SelectionSchema } from "./plan.ts";
import { OutcomeSchema, outcomeOf } from "./result.ts";
import type { Result } from "./result.ts";

/** Separately versioned schema for `rope check --summary --json`. */
export const SUMMARY_SCHEMA_VERSION = 1;

const MAX_RULES = 20;
const MAX_SAMPLES_PER_RULE = 3;
const MAX_INCOMPLETE_GROUPS = 20;
const MAX_INCOMPLETE_PATHS = 5;

export const FindingSampleSchema = z
  .object({
    line: z.number().int().positive(),
    message: z.string(),
    path: z.string().min(1),
  })
  .readonly();

export const RuleSummarySchema = z
  .object({
    count: z.number().int().positive(),
    rule: z.string().min(1),
    sample: z.array(FindingSampleSchema).readonly(),
    source: z.string().min(1),
  })
  .readonly();
export type RuleSummary = z.infer<typeof RuleSummarySchema>;

export const DelegatedGroupSchema = z
  .object({
    count: z.number().int().positive(),
    domains: z.array(z.string().min(1)).readonly(),
    source: ProvenanceSchema,
    tool: z.string().min(1),
  })
  .readonly();

export const IncompleteGroupSchema = z
  .object({
    adapter: z.string().min(1),
    count: z.number().int().positive(),
    reason: z.string().min(1),
    samplePaths: z.array(z.string().min(1)).readonly(),
  })
  .readonly();

export const CheckSummarySchema = z
  .object({
    advisory: z
      .object({
        count: z.number().int().nonnegative(),
        rules: z.array(RuleSummarySchema).readonly(),
      })
      .readonly(),
    blocking: z
      .object({
        count: z.number().int().nonnegative(),
        rules: z.array(RuleSummarySchema).readonly(),
      })
      .readonly(),
    counts: z
      .object({
        delegated: z.number().int().nonnegative(),
        files: z.number().int().nonnegative(),
        fixed: z.number().int().nonnegative(),
        incomplete: z.number().int().nonnegative(),
        passed: z.number().int().nonnegative(),
        skipped: z.number().int().nonnegative(),
        steps: z.number().int().nonnegative(),
      })
      .readonly(),
    delegated: z.array(DelegatedGroupSchema).readonly(),
    incomplete: z.array(IncompleteGroupSchema).readonly(),
    notices: z.array(z.string().min(1)).min(1).readonly().optional(),
    omitted: z
      .object({
        advisoryFindings: z.number().int().nonnegative(),
        blockingFindings: z.number().int().nonnegative(),
        incompleteSteps: z.number().int().nonnegative(),
      })
      .readonly(),
    outcome: OutcomeSchema,
    root: z.string().min(1),
    schemaVersion: z.literal(SUMMARY_SCHEMA_VERSION),
    selection: SelectionSchema,
  })
  .readonly();
export type CheckSummary = z.infer<typeof CheckSummarySchema>;

interface RuleBucket {
  count: number;
  readonly rule: string;
  readonly sample: { line: number; message: string; path: string }[];
  readonly source: string;
}

const bucketFindings = (
  result: Result,
  advisory: boolean
): {
  readonly count: number;
  readonly omitted: number;
  readonly rules: readonly RuleSummary[];
} => {
  const buckets = new Map<string, RuleBucket>();
  let total = 0;
  for (const step of result.steps) {
    for (const finding of step.findings) {
      const isAdvisory = finding.enforcement?.level === "advisory";
      if (isAdvisory !== advisory) {
        continue;
      }
      total += 1;
      const key = `${finding.source}\0${finding.rule}`;
      let bucket = buckets.get(key);
      if (bucket === undefined) {
        bucket = {
          count: 0,
          rule: finding.rule,
          sample: [],
          source: finding.source,
        };
        buckets.set(key, bucket);
      }
      bucket.count += 1;
      if (bucket.sample.length < MAX_SAMPLES_PER_RULE) {
        bucket.sample.push({
          line: finding.range.start.line,
          message: finding.message,
          path: finding.path,
        });
      }
    }
  }
  const ordered = [...buckets.values()].toSorted(
    (a, b) =>
      b.count - a.count ||
      a.rule.localeCompare(b.rule) ||
      a.source.localeCompare(b.source)
  );
  const kept = ordered.slice(0, MAX_RULES);
  const shownSamples = kept.reduce((sum, item) => sum + item.sample.length, 0);
  return { count: total, omitted: total - shownSamples, rules: kept };
};

const compareOrigins = (
  a: CheckSummary["delegated"][number]["source"],
  b: CheckSummary["delegated"][number]["source"]
): number => {
  if (a.kind !== b.kind) {
    return a.kind.localeCompare(b.kind);
  }
  if (a.kind === "file" && b.kind === "file") {
    return a.file.localeCompare(b.file) || a.key.localeCompare(b.key);
  }
  return 0;
};

const summarizeDelegated = (result: Result) => {
  const groups = new Map<
    string,
    {
      count: number;
      readonly domains: readonly string[];
      readonly source: CheckSummary["delegated"][number]["source"];
      readonly tool: string;
    }
  >();
  for (const entry of result.plan.paths) {
    for (const delegate of entry.delegated ?? []) {
      const key = JSON.stringify([
        delegate.tool,
        delegate.domains,
        delegate.source,
      ]);
      const existing = groups.get(key);
      if (existing === undefined) {
        groups.set(key, {
          count: 1,
          domains: delegate.domains,
          source: delegate.source,
          tool: delegate.tool,
        });
      } else {
        existing.count += 1;
      }
    }
  }
  return [...groups.values()].toSorted(
    (a, b) => a.tool.localeCompare(b.tool) || compareOrigins(a.source, b.source)
  );
};

const summarizeIncomplete = (result: Result) => {
  const groups = new Map<
    string,
    {
      readonly adapter: string;
      count: number;
      readonly reason: string;
      readonly samplePaths: string[];
    }
  >();
  let total = 0;
  for (const step of result.steps) {
    if (step.status !== "incomplete") {
      continue;
    }
    total += 1;
    const reason =
      step.reason === undefined || step.reason.trim() === ""
        ? "no reason given"
        : step.reason;
    const key = `${step.adapter}\0${reason}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { adapter: step.adapter, count: 0, reason, samplePaths: [] };
      groups.set(key, group);
    }
    group.count += 1;
    if (group.samplePaths.length < MAX_INCOMPLETE_PATHS) {
      group.samplePaths.push(step.path);
    }
  }
  const ordered = [...groups.values()].toSorted(
    (a, b) =>
      b.count - a.count ||
      a.adapter.localeCompare(b.adapter) ||
      a.reason.localeCompare(b.reason)
  );
  const kept = ordered.slice(0, MAX_INCOMPLETE_GROUPS);
  const shown = kept.reduce((sum, item) => sum + item.samplePaths.length, 0);
  return { groups: kept, omitted: total - shown };
};

/** Builds a compact, bounded summary of a check result for agents and CI logs. */
export const summarizeResult = (result: Result): CheckSummary => {
  const blocking = bucketFindings(result, false);
  const advisory = bucketFindings(result, true);
  const incomplete = summarizeIncomplete(result);
  const delegated = summarizeDelegated(result);
  const skipped = result.plan.paths.filter(
    (entry) => entry.skipped !== undefined
  ).length;
  const delegatedPaths = result.plan.paths.filter(
    (entry) => (entry.delegated?.length ?? 0) > 0
  ).length;
  const countStatus = (status: Result["steps"][number]["status"]) =>
    result.steps.filter((step) => step.status === status).length;

  return {
    advisory: { count: advisory.count, rules: advisory.rules },
    blocking: { count: blocking.count, rules: blocking.rules },
    counts: {
      delegated: delegatedPaths,
      files: result.plan.paths.length,
      fixed: countStatus("fixed"),
      incomplete: countStatus("incomplete"),
      passed: countStatus("passed"),
      skipped,
      steps: result.steps.length,
    },
    delegated,
    incomplete: incomplete.groups,
    ...(result.notices === undefined ? {} : { notices: result.notices }),
    omitted: {
      advisoryFindings: advisory.omitted,
      blockingFindings: blocking.omitted,
      incompleteSteps: incomplete.omitted,
    },
    outcome: outcomeOf(result.steps),
    root: result.plan.root,
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    selection: result.plan.selection,
  };
};
