import { z } from "zod";

import { ToolStatusSchema } from "./doctor.ts";
import { PlanSchema } from "./plan.ts";
import { outcomeOf, ResultSchema } from "./result.ts";

/** A bounded child PATH lookup. It is not evidence of an adapter's invocation. */
export const RepairPathProbeSchema = z
  .object({
    // Accept a command name only. Local paths and arguments stay in the hook.
    command: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/iu),
    resolution: z.enum(["direct", "missing", "symlink", "unknown"]),
  })
  .readonly();
export type RepairPathProbe = z.infer<typeof RepairPathProbeSchema>;

/** An observed attempt, kept separately from its author's recommendation. */
export const RepairInputSchema = z.object({
  /** A fixture child PATH lookup. Absent in records written before this evidence existed. */
  childPathProbe: RepairPathProbeSchema.optional(),
  convention: z.object({
    authored: z.object({
      failing: z.string(),
      passing: z.string(),
      rationale: z.string().min(1),
    }),
    file: z.string().min(1),
    hash: z.string().min(1),
    rule: z.string().min(1),
  }),
  edit: z.object({
    baseFiles: z.record(z.string().min(1), z.string()),
    baseRevision: z.string().min(1),
    patch: z.string(),
  }),
  event: z.object({
    host: z.literal("claude-code"),
    id: z.string().min(1),
    session: z.string().min(1),
  }),
  original: ResultSchema,
  policy: z.object({
    file: z.string().min(1),
    hash: z.string().min(1),
  }),
  repository: z.string().min(1),
  result: ResultSchema,
  tools: z.array(ToolStatusSchema),
});
export type RepairInput = z.infer<typeof RepairInputSchema>;

// Historical observations retain their original finding IDs. Only the offline
// reader accepts them; new repairs and qualification require current results.
const ArchivedV3ToV8ResultSchema = z
  .object({
    ...ResultSchema.unwrap().shape,
    plan: PlanSchema.unwrap()
      .extend({ schemaVersion: z.literal([3, 4, 5, 6, 7, 8]) })
      .readonly(),
    schemaVersion: z.literal([3, 4, 5, 6, 7, 8]),
  })
  .refine((result) => result.schemaVersion === result.plan.schemaVersion, {
    message: "result and plan schema versions must match",
    path: ["plan", "schemaVersion"],
  })
  .refine((result) => result.outcome === outcomeOf(result.steps))
  .readonly();

const ArchivedV2ResultSchema = z
  .object({
    ...ResultSchema.unwrap().shape,
    plan: PlanSchema.unwrap()
      .omit({ evaluation: true })
      .extend({
        schemaVersion: z.literal(2),
      })
      .readonly(),
    schemaVersion: z.literal(2),
  })
  .refine((result) => result.outcome === outcomeOf(result.steps))
  .readonly();

const ObservedResultSchema = z.union([
  ResultSchema,
  ArchivedV3ToV8ResultSchema,
  ArchivedV2ResultSchema,
]);

export const RepairRecordSchema = RepairInputSchema.extend({
  capturedAt: z.iso.datetime(),
  evidence: z.literal("observed"),
  id: z.string().regex(/^[a-f0-9]{64}$/u),
  original: ObservedResultSchema,
  result: ObservedResultSchema,
  schemaVersion: z.literal(1),
}).readonly();
export type RepairRecord = z.infer<typeof RepairRecordSchema>;
