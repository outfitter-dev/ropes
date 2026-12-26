import { z } from "zod";

/** The committed record of findings a repository has not fixed yet. */
export const BASELINE_FILE = ".ropes/baseline.json";

/**
 * Provisional and unstable. A reader that meets a version it does not know
 * must stop, never guess.
 */
export const BASELINE_VERSION = 0;

/**
 * Written instead once a count names a project. A Ropes that does not know
 * those counts then stops, rather than block the findings they hold.
 */
export const PROJECT_BASELINE_VERSION = 1;

/**
 * The key of a count: `<tool>/<rule>`, or `<tool>/<rule> (<project>)` when it
 * covers the findings of one project only.
 */
export const recordedKey = (rule: string, project?: string): string =>
  project === undefined ? rule : `${rule} (${project})`;

/** A repository names its own rules as it likes, so nothing is read from one. */
const LOCAL_RULE = /^[^/]+\/local\//u;

/** Reads a key back. No tool puts a space before a bracket in a rule name. */
export const parseRecordedKey = (
  key: string
): { readonly project?: string; readonly rule: string } => {
  const open = key.indexOf(" (");
  return open > 0 &&
    !LOCAL_RULE.test(key) &&
    key.endsWith(")") &&
    key.length > open + 3
    ? { project: key.slice(open + 2, -1), rule: key.slice(0, open) }
    : { rule: key };
};

/** By `recordedKey`, how many findings of the rule one file may hold. */
export const RecordedSchema = z
  .record(z.string().min(1), z.number().int().min(1))
  .readonly();
export type Recorded = z.infer<typeof RecordedSchema>;

/** Version of the separate numeric ceilings section inside `.ropes/baseline.json`. */
export const CEILINGS_VERSION = 1;

/** Per-file numeric ceilings, separate from v0 finding-count entries. */
export const CeilingsRecordSchema = z
  .object({
    "max-lines": z
      .record(z.string().min(1), z.number().int().min(1))
      .readonly()
      .optional(),
    version: z.literal(CEILINGS_VERSION),
  })
  .readonly();
export type CeilingsRecord = z.infer<typeof CeilingsRecordSchema>;

/** A count cannot cover growth on a file governed by a numeric ceiling. */
export const ceilingSupersedes = (
  ceilings: CeilingsRecord | undefined,
  file: string,
  rule: string
): boolean =>
  ceilings?.["max-lines"] !== undefined &&
  Object.hasOwn(ceilings["max-lines"], file) &&
  (rule === "max-lines" ||
    rule.endsWith("/max-lines") ||
    rule.endsWith("(max-lines)"));

/** The file as it is written: counts by root-relative path, then by rule. */
export const BaselineFileSchema = z
  .object({
    ceilings: CeilingsRecordSchema.optional(),
    entries: z.record(z.string().min(1), RecordedSchema).readonly(),
    version: z.union([
      z.literal(BASELINE_VERSION),
      z.literal(PROJECT_BASELINE_VERSION),
    ]),
  })
  .readonly();

/** The record a plan was resolved with: which file, and its exact bytes. */
export const BaselineSourceSchema = z
  .object({ file: z.string().min(1), sha256: z.string().min(1) })
  .readonly();
export type BaselineSource = z.infer<typeof BaselineSourceSchema>;

/** A file that holds more findings of a rule than its record allows. */
export const OverRecordSchema = z
  .object({
    found: z.number().int().min(1),
    path: z.string().min(1),
    recorded: z.number().int().min(1),
    /** The rule, and the project if any, as the record names it. */
    rule: z.string().min(1),
  })
  .readonly();
export type OverRecord = z.infer<typeof OverRecordSchema>;

/** What the record did in one run. */
export const BaselineSummarySchema = z
  .object({
    /** Recorded findings a completed check no longer reports. */
    fixed: z.number().int().min(0),
    /** Findings within their record, reported as advisory. */
    held: z.number().int().min(0),
    over: z.array(OverRecordSchema).readonly(),
  })
  .readonly();
export type BaselineSummary = z.infer<typeof BaselineSummarySchema>;

/** The record as the resolver takes it. */
export interface Baseline extends BaselineSource {
  readonly ceilings?: CeilingsRecord;
  readonly entries: ReadonlyMap<string, Recorded>;
}
