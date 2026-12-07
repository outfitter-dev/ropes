import { z } from "zod";

import { FactObservationSchema, FactSchema } from "./facts.ts";
import { FixReportSchema } from "./fix.ts";
import { ProvenanceSchema } from "./plan.ts";
import { StepResultSchema } from "./result.ts";

export const SettingsReportSchema = z
  .object({
    observations: z.array(FactObservationSchema).readonly(),
    stated: z.array(FactSchema).readonly(),
    steps: z.array(StepResultSchema).readonly(),
  })
  .readonly();
export type SettingsReport = z.infer<typeof SettingsReportSchema>;

/** Whether a tool the plan needs can run here. */
export const ToolStatusSchema = z
  .object({
    /** Present when the tool runs although it is newer than its pin. */
    notice: z.string().optional(),
    /** Why the tool cannot run. Absent when it can. */
    problem: z.string().optional(),
    tool: z.string().min(1),
    /** The installed version, when the tool reported one. */
    version: z.string().optional(),
    versionRange: z.string().min(1),
  })
  .readonly();
export type ToolStatus = z.infer<typeof ToolStatusSchema>;

/** A file filter that has to change before an idle check reads a file. */
export const IdleBlockerSchema = z
  .object({
    setting: z.enum(["include", "exclude"]),
    /** Where that filter is stated. */
    source: ProvenanceSchema,
  })
  .readonly();
export type IdleBlocker = z.infer<typeof IdleBlockerSchema>;

/**
 * A check that is switched on and that the config leaves without a file to
 * read, although the repository has files of its kind.
 */
export const IdleCheckSchema = z
  .object({
    adapter: z.string().min(1),
    /**
     * The filters that leave the files out, `include` first. Each one named
     * has to change for the check to read every file of its kind.
     */
    blockers: z.array(IdleBlockerSchema).min(1).max(2).readonly(),
    /** One of the files left out. */
    example: z.string().min(1),
    /** How many files of its kind the check would read with none left out. */
    files: z.number().int().positive(),
    /** The policy key that switches the check on. */
    setting: z.string().min(1),
    tool: z.string().min(1),
  })
  .readonly();
export type IdleCheck = z.infer<typeof IdleCheckSchema>;

/**
 * What `doctor` did about the record of unfixed findings. Without `--fix`
 * it runs no check and only names recorded files that are gone.
 */
export const BaselineUpkeepSchema = z
  .object({
    /** True when the whole repository was checked, which `--fix` does. */
    checked: z.boolean(),
    /** Unified diff of the change. Empty when the record is as it was. */
    diff: z.string(),
    /** Recorded files that are no longer in the repository. */
    dropped: z.array(z.string().min(1)).readonly(),
    file: z.string().min(1),
    /** True when a step of the check could not run, so counts were kept. */
    incomplete: z.boolean(),
    /** Recorded findings taken out under rules the plan shows ran. */
    lowered: z.number().int().min(0),
    notes: z.array(z.string()).readonly(),
    /** Why the record was left alone, when it was. */
    problem: z.string().optional(),
    /**
     * Findings no longer reported under rules Ropes cannot confirm ran.
     * `doctor` leaves those counts for `rope rules baseline`.
     */
    skipped: z.number().int().min(0),
    /** False for a report or a dry run: the record is as it was. */
    written: z.boolean(),
  })
  .readonly();
export type BaselineUpkeep = z.infer<typeof BaselineUpkeepSchema>;

/**
 * Provisional and unstable. What `doctor` found: the run of the steps that
 * keep the Ropes setup, the tools the workspace's plan needs, and, with
 * `--fix`, what was written.
 */
export const DoctorReportSchema = FixReportSchema.unwrap()
  .omit({ stopped: true })
  .extend({
    /** The record of unfixed findings, when the repository keeps one. */
    baseline: BaselineUpkeepSchema.optional(),
    /** True when the run was asked to repair, not only to report. */
    fix: z.boolean(),
    /**
     * The checks that are on and have no file to read here. They do not
     * change the outcome. Absent in a report written before the field
     * existed.
     */
    idle: z.array(IdleCheckSchema).readonly().optional(),
    /**
     * The rule packs that apply here and that the config neither names nor
     * turns off. They do not change the outcome.
     */
    notAdopted: z.array(z.string().min(1)).readonly(),
    /** Shared policy and the observations used to inspect active tool settings. */
    settings: SettingsReportSchema.optional(),
    tools: z.array(ToolStatusSchema).readonly(),
  })
  .readonly();
export type DoctorReport = z.infer<typeof DoctorReportSchema>;
