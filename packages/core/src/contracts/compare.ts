import { z } from "zod";

import { ProvenanceSchema, SCHEMA_VERSION } from "./plan.ts";

/**
 * Why Ropes does not check a file with a tool that checks it on its own.
 * `excluded` and `not-included` are the config leaving the file out,
 * `generated` is git marking the file as generated output, `off`
 * is the check not being switched on, `delegated` is a file the config
 * hands to another tool for this kind of check, `no-step` is a file Ropes
 * plans and hands to other checks only, and `unseen` is a file Ropes does
 * not find, such as one version control ignores.
 */
export const ComparedWhySchema = z.enum([
  "excluded",
  "not-included",
  "generated",
  "off",
  "delegated",
  "no-step",
  "unseen",
]);
export type ComparedWhy = z.infer<typeof ComparedWhySchema>;

export const ToolOnlySchema = z
  .object({
    /** Root-relative path. */
    path: z.string().min(1),
    /** The setting that decided it, when one did. */
    source: ProvenanceSchema.optional(),
    why: ComparedWhySchema,
  })
  .readonly();
export type ToolOnly = z.infer<typeof ToolOnlySchema>;

/** One tool, and the files it checks on its own beside the files Ropes hands it. */
export const ComparedToolSchema = z
  .object({
    adapter: z.string().min(1),
    /** How many files both check. */
    both: z.number().int().nonnegative(),
    /** Why the tool's own list could not be read. Only when incomplete. */
    reason: z.string().min(1).optional(),
    /** Files Ropes hands the tool that the tool leaves out on its own. */
    ropesOnly: z.array(z.string().min(1)).readonly(),
    status: z.enum(["same", "differs", "incomplete"]),
    tool: z.string().min(1),
    /** Files the tool checks on its own that Ropes does not hand it. */
    toolOnly: z.array(ToolOnlySchema).readonly(),
  })
  .readonly();
export type ComparedTool = z.infer<typeof ComparedToolSchema>;

export const NotComparedSchema = z
  .object({
    adapter: z.string().min(1),
    reason: z.string().min(1),
    tool: z.string().min(1),
  })
  .readonly();
export type NotCompared = z.infer<typeof NotComparedSchema>;

/** One finding, as two engines can be matched on it. */
export const OccurrenceSchema = z
  .object({
    line: z.number().int().min(1),
    /** Root-relative path. */
    path: z.string().min(1),
    /** The rule's id in the spelling both engines share. */
    rule: z.string().min(1),
  })
  .readonly();
export type Occurrence = z.infer<typeof OccurrenceSchema>;

/**
 * One tool Ropes replaced, and its findings beside those of the tool Ropes
 * runs in its place, on the files Ropes plans for that check. `same` is the
 * same findings, `additions` is findings only Ropes reports, and `differs`
 * is a finding the replaced tool reports and Ropes does not.
 */
export const ComparedFindingsSchema = z
  .object({
    adapter: z.string().min(1),
    /** How many findings both report. */
    both: z.number().int().nonnegative(),
    /** How many files both tools were run on. */
    files: z.number().int().nonnegative(),
    /** Why one of the two runs could not be read. Only when incomplete. */
    reason: z.string().min(1).optional(),
    /** Findings only the replaced tool reports. */
    replacedOnly: z.array(OccurrenceSchema).readonly(),
    /** The name of the tool the repository used before. */
    replaces: z.string().min(1),
    /** Findings only the tool Ropes runs reports. */
    ropesOnly: z.array(OccurrenceSchema).readonly(),
    status: z.enum(["same", "additions", "differs", "incomplete"]),
    tool: z.string().min(1),
  })
  .readonly();
export type ComparedFindings = z.infer<typeof ComparedFindingsSchema>;

/**
 * What `compare` prints: for each tool that can list the files it checks
 * when it runs on its own, how that list differs from the Ropes plan, and
 * for each tool Ropes replaced, how its findings differ from the new one's.
 */
export const CompareReportSchema = z
  .object({
    compared: z.array(ComparedToolSchema).readonly(),
    /** Tools Ropes replaced that the repository still has set up. */
    findings: z.array(ComparedFindingsSchema).readonly(),
    /** Tools with a check that is on and no list to compare. */
    notCompared: z.array(NotComparedSchema).readonly(),
    schemaVersion: z.literal(SCHEMA_VERSION),
  })
  .readonly();
export type CompareReport = z.infer<typeof CompareReportSchema>;
