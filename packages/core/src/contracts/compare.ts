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
    /** The compiler config this row is for, when the check reads one per project. */
    project: z.string().min(1).optional(),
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
    /** The compiler config this row is for, when the check reads one per project. */
    project: z.string().min(1).optional(),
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
 * One file of the repository whose code a replaced tool ran, or that names
 * code it ran, because the person running the comparison allowed that kind.
 */
export const RanCodeSchema = z
  .object({
    /** Root-relative. */
    file: z.string().min(1),
    kind: z.enum(["config", "extensions"]),
  })
  .readonly();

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
    /** The compiler config this row is for, when the check reads one per project. */
    project: z.string().min(1).optional(),
    /** The repository's code that ran for this, by leave. Absent for none. */
    ranCode: z.array(RanCodeSchema).readonly().optional(),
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
 * One rule a replaced tool and the tool Ropes runs are set up differently
 * for. A `state` is a rule only one of them runs: `unstated` is a rule that
 * is off for Ropes and that the old config does not name, so the old tool
 * runs it when it has that rule. An `option` is a setting of a rule both run.
 */
export const RuleDifferenceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("state"),
      replaced: z.enum(["on", "off", "unstated"]),
      ropes: z.enum(["on", "off"]),
      rule: z.string().min(1),
    })
    .readonly(),
  z
    .object({
      kind: z.literal("option"),
      /** The option's name as the tool Ropes runs spells it. */
      option: z.string().min(1),
      replaced: z.unknown(),
      /** Absent when the tool Ropes runs states no value for it. */
      ropes: z.unknown().optional(),
      rule: z.string().min(1),
    })
    .readonly(),
]);
export type RuleDifference = z.infer<typeof RuleDifferenceSchema>;

/**
 * One tool Ropes replaced, and how the rules its config sets differ from the
 * ones the tool Ropes runs resolves. Differences explain the findings. They
 * are reported, and they do not change the exit code.
 */
export const ComparedRulesSchema = z
  .object({
    adapter: z.string().min(1),
    differences: z.array(RuleDifferenceSchema).readonly(),
    /** The replaced tool's config that was read. Absent when incomplete. */
    file: z.string().min(1).optional(),
    /** What that config says that could not be set beside a rule. */
    notes: z.array(z.string().min(1)).readonly(),
    /** The compiler config this row is for, when the check reads one per project. */
    project: z.string().min(1).optional(),
    /** The repository's code that ran for this, by leave. Absent for none. */
    ranCode: z.array(RanCodeSchema).readonly().optional(),
    /** Why the rules could not be compared. Only when incomplete. */
    reason: z.string().min(1).optional(),
    /** The name of the tool the repository used before. */
    replaces: z.string().min(1),
    status: z.enum(["same", "differs", "incomplete"]),
    tool: z.string().min(1),
  })
  .readonly();
export type ComparedRules = z.infer<typeof ComparedRulesSchema>;

/**
 * What the whole comparison comes to. `ready` is the same files both ways
 * and no finding only a replaced tool reports. `ready-with-additions` is
 * Ropes checking a file or reporting a finding the other side does not, and
 * losing nothing. `not-ready` is a tool checking a file on its own, or a
 * replaced tool reporting a finding, that Ropes does not. `incomplete` is a
 * part that could not be compared. `nothing-compared` is a run with no tool
 * to set beside the plan, which says nothing about readiness.
 */
export const CompareVerdictSchema = z.enum([
  "ready",
  "ready-with-additions",
  "not-ready",
  "incomplete",
  "nothing-compared",
]);
export type CompareVerdict = z.infer<typeof CompareVerdictSchema>;

/** Evidence for one existing gate named during adoption. */
export const AdoptionGateSchema = z
  .object({
    name: z.string().min(1),
    reason: z.string().min(1),
    status: z.enum(["covered", "gap", "unconfirmed", "retained"]),
  })
  .readonly();

export type AdoptionGate = z.infer<typeof AdoptionGateSchema>;

/**
 * What `compare` prints: for each tool that can list the files it checks
 * when it runs on its own, how that list differs from the Ropes plan, and
 * for each tool Ropes replaced, how its findings and its rules differ from
 * the new one's.
 */
export const CompareReportSchema = z
  .object({
    adoption: z.array(AdoptionGateSchema).readonly().optional(),
    /**
     * The names given to `--allow-code`. Absent when the run was not allowed
     * to run any of the repository's code.
     */
    allowedCode: z.array(z.string().min(1)).readonly().optional(),
    compared: z.array(ComparedToolSchema).readonly(),
    /** Tools Ropes replaced that the repository still has set up. */
    findings: z.array(ComparedFindingsSchema).readonly(),
    /** Tools with a check that is on and no list to compare. */
    notCompared: z.array(NotComparedSchema).readonly(),
    /** Replaced tools whose config is still here, rule by rule. */
    rules: z.array(ComparedRulesSchema).readonly(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    verdict: CompareVerdictSchema,
  })
  .readonly();
export type CompareReport = z.infer<typeof CompareReportSchema>;
