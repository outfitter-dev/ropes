import { z } from "zod";

export const RiggingAdvisoryRuleSchema = z.enum([
  "source-text-test",
  "recurring-suppression-reason",
]);

export const RiggingAcknowledgmentSchema = z
  .strictObject({
    path: z
      .string()
      .min(1)
      .describe(
        "Repository-relative path of the reviewed finding being acknowledged."
      ),
    rationale: z
      .string()
      .min(1)
      .describe(
        "Human-reviewed reason this finding is intentional (for example, a shipped-stylesheet contract test)."
      ),
    reason: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Optional suppression reason substring for `recurring-suppression-reason` acknowledgments."
      ),
    rule: RiggingAdvisoryRuleSchema.describe(
      "Advisory Rigging rule being acknowledged."
    ),
  })
  .readonly();
export type RiggingAcknowledgment = z.infer<typeof RiggingAcknowledgmentSchema>;

export const RiggingSettingsSchema = z
  .strictObject({
    acknowledgments: z
      .array(RiggingAcknowledgmentSchema)
      .readonly()
      .optional()
      .describe(
        "Reviewed exceptions for legitimate `source-text-test` or `recurring-suppression-reason` findings. Stale entries that no longer match produce a finding."
      ),
    clustering_threshold: z
      .number()
      .int()
      .min(2)
      .optional()
      .describe(
        "Minimum occurrences of the same normalized suppression reason before reporting `recurring-suppression-reason` (default 3)."
      ),
    enabled: z
      .boolean()
      .optional()
      .describe("When true, deterministic check-placement checks run."),
    escalate_unacknowledged: z
      .boolean()
      .optional()
      .describe(
        "When true, unacknowledged `source-text-test` and `recurring-suppression-reason` findings block instead of staying advisory."
      ),
  })
  .readonly();
export type RiggingSettings = z.infer<typeof RiggingSettingsSchema>;
