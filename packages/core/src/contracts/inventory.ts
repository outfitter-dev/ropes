import { z } from "zod";

import { SCHEMA_VERSION } from "./plan.ts";

/** A declared operation, never evidence that a gate ran or covered a file. */
const ScriptStepSchema = z.strictObject({
  chain: z.array(z.string()).min(1).readonly(),
  command: z.string(),
  status: z.enum(["command", "opaque", "missing", "cycle", "limit", "invalid"]),
});

export const InventoryReportSchema = z
  .strictObject({
    schemaVersion: z.literal(SCHEMA_VERSION),
    script: z.string().min(1),
    steps: z
      .array(
        ScriptStepSchema.extend({
          action: z.enum(["compare", "keep", "existing", "review"]),
        }).readonly()
      )
      .readonly(),
  })
  .readonly();

export type ScriptStep = Readonly<z.infer<typeof ScriptStepSchema>>;
export type InventoryReport = z.infer<typeof InventoryReportSchema>;
