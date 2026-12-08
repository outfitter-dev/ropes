import { z } from "zod";

export const TerminologyAllowanceSchema = z
  .strictObject({
    file: z.string().min(1),
    lines: z.array(z.string()).min(1).readonly(),
    reason: z.string().min(1),
  })
  .readonly();
export type TerminologyAllowance = z.infer<typeof TerminologyAllowanceSchema>;

export const TerminologyRuleSchema = z
  .strictObject({
    allow: z.array(TerminologyAllowanceSchema).readonly().optional(),
    allow_files: z.array(z.string().min(1)).readonly().optional(),
    case_sensitive: z.boolean().optional(),
    id: z.string().min(1).optional(),
    match_paths: z.boolean().optional(),
    pattern: z.string().min(1).optional(),
    replacement: z.string().min(1).optional(),
    term: z.string().min(1).optional(),
  })
  .refine(
    (rule) => (rule.term !== undefined) !== (rule.pattern !== undefined),
    {
      message:
        "each terminology rule must state exactly one of `term` or `pattern`",
    }
  )
  .readonly();
export type TerminologyRule = z.infer<typeof TerminologyRuleSchema>;

export const TerminologySettingsSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
    exclude_files: z.array(z.string().min(1)).readonly().optional(),
    rules: z.array(TerminologyRuleSchema).min(1).readonly(),
  })
  .readonly();
export type TerminologySettings = z.infer<typeof TerminologySettingsSchema>;

export const TerminologyAllowFileSchema = z
  .record(
    z.string().min(1),
    z
      .object({
        lines: z.array(z.string()).readonly(),
        reason: z.string().min(1),
      })
      .readonly()
  )
  .readonly();
