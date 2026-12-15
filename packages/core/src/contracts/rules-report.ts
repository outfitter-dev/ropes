import { z } from "zod";

import {
  LocalRulesSchema,
  PackStateSchema,
  ProvenanceSchema,
  SCHEMA_VERSION,
} from "./plan.ts";

/**
 * `on` runs. `off` is named in the config's `rules.off`. `not-relevant` has
 * no file here that it is about. `not-adopted` has such a file, and the
 * config does not name the pack. `not-enabled` would run, and does not
 * because the repository has not switched rules on.
 */
export const RuleStandingSchema = z.enum([
  "on",
  "off",
  "not-relevant",
  "not-adopted",
  "not-enabled",
]);
export type RuleStanding = z.infer<typeof RuleStandingSchema>;

export const RulesPackSchema = PackStateSchema.unwrap()
  .extend({
    rules: z
      .array(
        z
          .object({
            id: z.string().min(1),
            off: ProvenanceSchema.optional(),
            state: RuleStandingSchema,
          })
          .readonly()
      )
      .readonly(),
    state: RuleStandingSchema,
  })
  .readonly();
export type RulesPack = z.infer<typeof RulesPackSchema>;

/** Provisional and unstable. The rule packs Ropes ships, as they stand here. */
export const RulesReportSchema = z
  .object({
    /** Whether the repository has switched rules on. */
    enabled: z.boolean(),
    /** The folders of its own rules the repository names, when it does. */
    localRules: LocalRulesSchema.optional(),
    /** What a person should know, one line each, such as a pack named in the config whose files the config leaves out. */
    notes: z.array(z.string()).readonly(),
    packs: z.array(RulesPackSchema).readonly(),
    schemaVersion: z.literal(SCHEMA_VERSION),
  })
  .readonly();
export type RulesReport = z.infer<typeof RulesReportSchema>;

/**
 * Provisional and unstable. What `rope rules adopt` did, or would do. It
 * only ever changes the Ropes config.
 */
export const RulesAdoptReportSchema = z
  .object({
    action: z.literal("adopt"),
    /** The packs the config now names, or would, that it did not before. */
    adopted: z.array(z.string().min(1)).readonly(),
    /** Root-relative files whose content changes. Empty when none does. */
    changed: z.array(z.string().min(1)).readonly(),
    /** Unified diff of the change. */
    diff: z.string(),
    /** What a person should know, one line each. */
    notes: z.array(z.string()).readonly(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    /** Why nothing was adopted. Present when a person has to act first. */
    stopped: z.array(z.string()).readonly().optional(),
    /** False for a preview: the config is as it was. */
    written: z.boolean(),
  })
  .readonly();
export type RulesAdoptReport = z.infer<typeof RulesAdoptReportSchema>;

/** A file that holds findings its record does not cover. */
export const PendingRecordSchema = z
  .object({
    found: z.number().int().min(1),
    path: z.string().min(1),
    /** 0 when no count applies, including when a numeric ceiling takes precedence. */
    recorded: z.number().int().min(0),
    /** `<tool>/<rule>`, as the record names it. */
    rule: z.string().min(1),
  })
  .readonly();
export type PendingRecord = z.infer<typeof PendingRecordSchema>;

/**
 * Provisional and unstable. What `rope rules baseline` did, or would do. It
 * only ever writes the record of unfixed findings.
 */
export const RulesBaselineReportSchema = z
  .object({
    /** Findings the record gains. */
    accepted: z.number().int().min(0),
    action: z.literal("baseline"),
    /** Unified diff of the change. Empty when the record is as it was. */
    diff: z.string(),
    /** Recorded files that are no longer in the repository. */
    dropped: z.array(z.string().min(1)).readonly(),
    file: z.string().min(1),
    /** True when a step could not run. Nothing says its files are clean. */
    incomplete: z.boolean(),
    /** Recorded findings a completed check no longer reports. */
    lowered: z.number().int().min(0),
    /** What a person should know, one line each. */
    notes: z.array(z.string()).readonly(),
    /** Findings the effective record does not cover. */
    pending: z.array(PendingRecordSchema).readonly(),
    /** Counts stored after the change, including those superseded by numeric ceilings. */
    recorded: z
      .object({
        files: z.number().int().min(0),
        findings: z.number().int().min(0),
      })
      .readonly(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    /**
     * Rules Ropes does not ship that were recorded in two files or more and
     * now have no count and no finding anywhere. A rule whose scope changed
     * looks like this.
     */
    silent: z.array(z.string().min(1)).readonly(),
    /**
     * The part of `lowered` under rules Ropes does not ship, where a narrowed
     * rule cannot be told from a fixed finding.
     */
    unconfirmed: z.number().int().min(0),
    /** False for a preview: the record is as it was. */
    written: z.boolean(),
  })
  .readonly();
export type RulesBaselineReport = z.infer<typeof RulesBaselineReportSchema>;
