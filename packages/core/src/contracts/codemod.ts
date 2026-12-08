import { z } from "zod";

import type { Outcome } from "./result.ts";
import { OutcomeSchema } from "./result.ts";

export const CODEMOD_SCHEMA_VERSION = 1 as const;

export const CodemodModeSchema = z.enum(["dry-run", "apply", "audit"]);
export type CodemodMode = z.infer<typeof CodemodModeSchema>;

export const CodemodOccurrenceSchema = z
  .object({
    column: z.number().int().positive(),
    file: z.string().min(1),
    fixable: z.boolean(),
    line: z.number().int().positive(),
    message: z.string(),
    replacement: z.string().optional(),
    ruleId: z.string().min(1),
  })
  .readonly();
export type CodemodOccurrence = z.infer<typeof CodemodOccurrenceSchema>;

export const CodemodReportSchema = z
  .object({
    changed: z.array(z.string().min(1)).readonly(),
    diff: z.string().optional(),
    matched: z.number().int().nonnegative(),
    mode: CodemodModeSchema,
    occurrences: z.array(CodemodOccurrenceSchema).readonly(),
    outcome: OutcomeSchema,
    reason: z.string().min(1).optional(),
    remaining: z.number().int().nonnegative(),
    ruleFile: z.string().min(1),
    schemaVersion: z.literal(CODEMOD_SCHEMA_VERSION),
    skipped: z.number().int().nonnegative(),
    transformed: z.number().int().nonnegative(),
  })
  .readonly();
export type CodemodReport = z.infer<typeof CodemodReportSchema>;

export interface CodemodRequest {
  readonly cwd: string;
  readonly mode: CodemodMode;
  readonly paths: readonly string[];
  readonly ruleFile: string;
}

export interface CodemodEngineInput {
  readonly mode: CodemodMode;
  readonly paths: readonly string[];
  readonly root: string;
  readonly ruleFile: string;
}

export type CodemodEngine = (
  input: CodemodEngineInput
) => Promise<CodemodReport>;

export const codemodExitOutcome = (report: CodemodReport): Outcome =>
  report.outcome;
