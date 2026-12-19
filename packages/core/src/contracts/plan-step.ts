import { z } from "zod";

import { PackageTargetSchema } from "./targets.ts";

/** A bundled method an adapter may use after a specific engine failure. */
export const RecoverySchema = z
  .object({
    /** The immutable bundled dependency providing this engine. */
    package: z.string().min(1),
    platform: z.enum(["darwin", "linux", "win32"]),
    tool: z.string().min(1),
    version: z.string().min(1),
    /** The precise failure that permits this recovery method to run. */
    when: z.string().min(1),
  })
  .readonly();
export type Recovery = z.infer<typeof RecoverySchema>;

export const PlanStepSchema = z
  .object({
    /** Adapter id from the registry. */
    adapter: z.string().min(1),
    /** A required policy fact could not be decided. The step cannot run. */
    incomplete: z.string().optional(),
    /**
     * The root-relative compiler config whose complete program this step
     * checks. With `adapter`, it names one start of a project engine, so two
     * projects that read the same file keep separate evidence.
     */
    project: z.string().min(1).optional(),
    /** Conditional recovery declared before the primary engine runs. */
    recovery: RecoverySchema.optional(),
    /**
     * True when what the step keeps is the Ropes setup. Then `doctor --fix`
     * writes it, and `fix` only checks it.
     */
    setup: z.boolean().optional(),
    /** Declared API support evidence consumed by this engine start. */
    target: PackageTargetSchema.optional(),
    /**
     * A wider range the step also accepts, with a notice, when the installed
     * tool is newer than the pin in `versionRange`. Absent in a strict run.
     */
    tolerates: z.string().min(1).optional(),
    /** The external tool the adapter drives. */
    tool: z.string().min(1),
    /** The version of the tool the step needs. */
    versionRange: z.string().min(1),
    /** Whether the step may write: under `fix`, or `doctor --fix` for setup. */
    writes: z.boolean(),
  })
  .readonly();
export type PlanStep = z.infer<typeof PlanStepSchema>;

/**
 * One start of an engine for a set of selected files. The batches are
 * what `check` and `fix` run, in this order.
 */
export const PlanBatchSchema = PlanStepSchema.unwrap()
  .extend({
    /** The root-relative package directory. `.` is the workspace itself. */
    package: z.string().min(1),
    /** Root-relative files, in plan order. Never empty. */
    paths: z.array(z.string().min(1)).min(1).readonly(),
    /** The rules the start runs, for an adapter that ships rule packs. */
    rules: z.array(z.string().min(1)).readonly().optional(),
    /** Project scope. Absent for adapters that operate on independent files. */
    unit: z.enum(["package", "workspace"]).optional(),
  })
  .readonly();
export type PlanBatch = z.infer<typeof PlanBatchSchema>;
