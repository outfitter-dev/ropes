import { z } from "zod";

// Inventory evolves separately from persisted check results.
export const INVENTORY_VERSION = 9;

/** A declared operation, never evidence that a gate ran or covered a file. */
const ScriptStepSchema = z.strictObject({
  chain: z.array(z.string()).min(1).readonly(),
  command: z.string(),
  status: z.enum(["command", "opaque", "missing", "cycle", "limit", "invalid"]),
});

export const InventoryReportSchema = z
  .strictObject({
    schemaVersion: z.literal(INVENTORY_VERSION),
    script: z.string().min(1),
    steps: z
      .array(
        ScriptStepSchema.extend({
          action: z.enum(["compare", "keep", "existing", "review"]),
          obligations: z
            .array(
              z.strictObject({
                kind: z.enum(["prepare", "report", "preserve-exit"]),
                line: z.number().int().positive().optional(),
                source: z.string().min(1),
              })
            )
            .readonly()
            .optional(),
        }).readonly()
      )
      .readonly(),
  })
  .readonly();

export type ScriptStep = Readonly<z.infer<typeof ScriptStepSchema>>;
export type InventoryReport = z.infer<typeof InventoryReportSchema>;
