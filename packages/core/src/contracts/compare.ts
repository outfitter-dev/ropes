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

/**
 * What `compare` prints: for each tool that can list the files it checks
 * when it runs on its own, how that list differs from the Ropes plan.
 */
export const CompareReportSchema = z
  .object({
    compared: z.array(ComparedToolSchema).readonly(),
    /** Tools with a check that is on and no list to compare. */
    notCompared: z.array(NotComparedSchema).readonly(),
    schemaVersion: z.literal(SCHEMA_VERSION),
  })
  .readonly();
export type CompareReport = z.infer<typeof CompareReportSchema>;
