import { z } from "zod";

import {
  PlanSchema,
  PlannedPathSchema,
  PlanStepSchema,
  PolicyValueSchema,
} from "./plan.ts";
import { outcomeOf, ResultSchema } from "./result.ts";
import { stepKey, stepLabel } from "./step-key.ts";

/**
 * Shared profile referenced by `WirePlannedPath.profile`, deduplicating the
 * package, policy table index, and step-profile index across paths.
 */
export const PlanProfileSchema = z
  .object({
    package: z.string().min(1),
    policy: z.number().int().nonnegative(),
    steps: z.number().int().nonnegative(),
  })
  .readonly();
export type PlanProfile = z.infer<typeof PlanProfileSchema>;

/** Normalized planned path for wire schema 9. */
export const WirePlannedPathSchema = PlannedPathSchema.unwrap()
  .omit({ package: true, policy: true, steps: true })
  .extend({
    /** Index into `plan.profiles`. */
    profile: z.number().int().nonnegative(),
  })
  .readonly();
export type WirePlannedPath = z.infer<typeof WirePlannedPathSchema>;

/** Normalized plan for wire schema 9. Losslessly decodes back to `Plan`. */
export const WirePlanSchema = PlanSchema.unwrap()
  .omit({ paths: true })
  .extend({
    paths: z.array(WirePlannedPathSchema).readonly(),
    policies: z.array(z.array(PolicyValueSchema).readonly()).readonly(),
    profiles: z.array(PlanProfileSchema).readonly(),
    stepProfiles: z.array(z.array(PlanStepSchema).readonly()).readonly(),
  })
  .superRefine((plan, ctx) => {
    for (let index = 0; index < plan.profiles.length; index += 1) {
      const profile = plan.profiles[index];
      if (profile === undefined) {
        continue;
      }
      if (profile.policy >= plan.policies.length) {
        ctx.addIssue({
          code: "custom",
          message: `profile ${index} references out-of-range policy index ${profile.policy}`,
          path: ["profiles", index, "policy"],
        });
      }
      if (profile.steps >= plan.stepProfiles.length) {
        ctx.addIssue({
          code: "custom",
          message: `profile ${index} references out-of-range stepProfile index ${profile.steps}`,
          path: ["profiles", index, "steps"],
        });
      }
    }
    for (let index = 0; index < plan.paths.length; index += 1) {
      const entry = plan.paths[index];
      if (entry !== undefined && entry.profile >= plan.profiles.length) {
        ctx.addIssue({
          code: "custom",
          message: `path ${entry.path} references out-of-range profile index ${entry.profile}`,
          path: ["paths", index, "profile"],
        });
      }
    }
  })
  .readonly();
export type WirePlan = z.infer<typeof WirePlanSchema>;

/**
 * Clean passed steps summarized per plan batch. When `paths` is absent, every
 * path in `plan.batches[batch]` passed cleanly without findings or reasons.
 */
export const PassedBatchSchema = z
  .object({
    batch: z.number().int().nonnegative(),
    paths: z.array(z.string().min(1)).min(1).readonly().optional(),
  })
  .readonly();
export type PassedBatch = z.infer<typeof PassedBatchSchema>;

/** Normalized result for wire schema 9. Losslessly decodes back to `Result`. */
export const WireResultSchema = z
  .object({
    ...ResultSchema.unwrap().shape,
    passed: z.array(PassedBatchSchema).min(1).readonly().optional(),
    plan: WirePlanSchema,
  })
  .superRefine((result, ctx) => {
    if (result.outcome !== outcomeOf(result.steps)) {
      ctx.addIssue({
        code: "custom",
        message: "outcome does not agree with the step statuses",
        path: ["outcome"],
      });
    }
    const seen = new Set<string>();
    for (const step of result.steps) {
      seen.add(stepKey(step, step.path));
    }
    const { batches } = result.plan;
    for (let index = 0; index < (result.passed?.length ?? 0); index += 1) {
      const entry = result.passed?.[index];
      if (entry === undefined) {
        continue;
      }
      const batch = batches[entry.batch];
      if (batch === undefined) {
        ctx.addIssue({
          code: "custom",
          message: `passed entry ${index} references out-of-range batch ${entry.batch}`,
          path: ["passed", index, "batch"],
        });
        continue;
      }
      const batchPaths = new Set(batch.paths);
      const covered = entry.paths ?? batch.paths;
      for (const file of covered) {
        if (!batchPaths.has(file)) {
          ctx.addIssue({
            code: "custom",
            message: `passed path ${file} is not in batch ${entry.batch}`,
            path: ["passed", index, "paths"],
          });
        }
        const key = stepKey(batch, file);
        if (seen.has(key)) {
          ctx.addIssue({
            code: "custom",
            message: `duplicate step evidence for ${stepLabel(batch)} on ${file}`,
            path: ["passed", index],
          });
        }
        seen.add(key);
      }
    }
  })
  .readonly();
export type WireResult = z.infer<typeof WireResultSchema>;
