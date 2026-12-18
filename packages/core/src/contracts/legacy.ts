import { READABLE_SCHEMA_VERSIONS, SCHEMA_VERSION } from "./plan.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readable = (version: unknown): boolean =>
  typeof version === "number" && READABLE_SCHEMA_VERSIONS.includes(version);

/**
 * Lifts a plan or result written under an earlier readable schema to the
 * current version. Only the version numbers change: an earlier readable
 * shape is already valid under the current one. Anything else is returned
 * as it came, so an unknown version still fails as unknown.
 */
export const upgradeReadable = (input: unknown): unknown => {
  if (!isRecord(input) || !readable(input.schemaVersion)) {
    return input;
  }
  const { plan } = input;
  if (plan !== undefined) {
    if (!isRecord(plan) || plan.schemaVersion !== input.schemaVersion) {
      return input;
    }
    return {
      ...input,
      plan: { ...plan, schemaVersion: SCHEMA_VERSION },
      schemaVersion: SCHEMA_VERSION,
    };
  }
  return { ...input, schemaVersion: SCHEMA_VERSION };
};
