import { z } from "zod";

import { CleanupReportSchema } from "./cleanup.ts";
import type { CleanupReport } from "./cleanup.ts";
import { FindingSchema } from "./finding.ts";
import type { Finding } from "./finding.ts";
import { upgradeReadable } from "./legacy.ts";
import { PlanSchema, SCHEMA_VERSION } from "./plan.ts";
import type { Plan } from "./plan.ts";
import { ResultSchema } from "./result.ts";
import type { Result } from "./result.ts";
import { CheckSummarySchema, SUMMARY_SCHEMA_VERSION } from "./summary.ts";
import type { CheckSummary } from "./summary.ts";
import {
  decodePlan,
  decodeResult,
  WirePlanSchema,
  WireResultSchema,
} from "./wire.ts";

export type ContractError =
  /** The document names a schema version this build does not know. */
  | { readonly kind: "unknown-version"; readonly found: unknown }
  | { readonly kind: "invalid"; readonly issues: readonly string[] };

export type Parsed<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ContractError };

const VersionedSchema = z.object({ schemaVersion: z.unknown() });

const issuesOf = (error: z.ZodError): readonly string[] =>
  error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);

const parseWith = <T>(schema: z.ZodType<T>, input: unknown): Parsed<T> => {
  const parsed = schema.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { error: { issues: issuesOf(parsed.error), kind: "invalid" }, ok: false };
};

/** Checks the version first, so an unknown version is never read as a shape error. */
const parseVersioned = <T>(
  schema: z.ZodType<T>,
  original: unknown
): Parsed<T> => {
  const input = upgradeReadable(original);
  const versioned = VersionedSchema.safeParse(input);
  if (versioned.success && versioned.data.schemaVersion !== SCHEMA_VERSION) {
    return {
      error: { found: versioned.data.schemaVersion, kind: "unknown-version" },
      ok: false,
    };
  }
  return parseWith(schema, input);
};

const isWirePlan = (input: unknown): boolean =>
  typeof input === "object" && input !== null && "profiles" in input;

const isWireResult = (input: unknown): boolean =>
  typeof input === "object" &&
  input !== null &&
  ("passed" in input || ("plan" in input && isWirePlan(input.plan)));

export const parsePlan = (input: unknown): Parsed<Plan> => {
  if (!isWirePlan(input)) {
    return parseVersioned(PlanSchema, input);
  }
  const parsed = parseVersioned(WirePlanSchema, input);
  return parsed.ok ? { ok: true, value: decodePlan(parsed.value) } : parsed;
};

export const parseResult = (input: unknown): Parsed<Result> => {
  if (!isWireResult(input)) {
    return parseVersioned(ResultSchema, input);
  }
  const parsed = parseVersioned(WireResultSchema, input);
  return parsed.ok ? { ok: true, value: decodeResult(parsed.value) } : parsed;
};

/** Parses the separately versioned `rope check --summary --json` output. */
export const parseSummary = (input: unknown): Parsed<CheckSummary> => {
  const versioned = VersionedSchema.safeParse(input);
  if (
    versioned.success &&
    versioned.data.schemaVersion !== SUMMARY_SCHEMA_VERSION
  ) {
    return {
      error: { found: versioned.data.schemaVersion, kind: "unknown-version" },
      ok: false,
    };
  }
  return parseWith(CheckSummarySchema, input);
};

/** A finding carries no version of its own. It is versioned by its result. */
export const parseFinding = (input: unknown): Parsed<Finding> =>
  parseWith(FindingSchema, input);

export const parseCleanup = (input: unknown): Parsed<CleanupReport> => {
  const versioned = VersionedSchema.safeParse(input);
  if (versioned.success && versioned.data.schemaVersion !== 1) {
    return {
      error: { found: versioned.data.schemaVersion, kind: "unknown-version" },
      ok: false,
    };
  }
  return parseWith(CleanupReportSchema, input);
};
