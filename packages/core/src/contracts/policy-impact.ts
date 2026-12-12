import { z } from "zod";

import { SelectionSchema } from "./plan.ts";

const Counts = z.object({
  advisory: z.number().int().nonnegative(),
  blocking: z.number().int().nonnegative(),
  held: z.number().int().nonnegative(),
});

/** One observed check evaluated under two scheduled enforcement instants. */
export const PolicyImpactSchema = z.object({
  after: z.string(),
  before: z.string(),
  groups: z.array(
    z.object({
      after: Counts,
      before: Counts,
      path: z.string(),
      rule: z.string(),
    })
  ),
  incomplete: z.array(
    z.object({
      adapter: z.string(),
      path: z.string(),
      reason: z.string(),
    })
  ),
  schemaVersion: z.literal(1),
  selectedFiles: z.number().int().nonnegative(),
  selection: SelectionSchema,
  totals: z.object({ after: Counts, before: Counts }),
});
export type PolicyImpact = z.infer<typeof PolicyImpactSchema>;
