import type { ToolTable } from "../../contracts/config.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasRopesRule = (rules: unknown): boolean =>
  isRecord(rules) && Object.keys(rules).some((key) => key.startsWith("ropes/"));

/** True when `[tools.oxlint]` configures any `ropes/*` rule (top-level or override). */
export const usesRopesPlugin = (table: ToolTable | undefined): boolean => {
  if (table === undefined) {
    return false;
  }
  if (hasRopesRule(table.rules)) {
    return true;
  }
  return (
    Array.isArray(table.overrides) &&
    table.overrides.some(
      (entry) => isRecord(entry) && hasRopesRule(entry.rules)
    )
  );
};

const localPlugin = (entry: unknown): string[] => {
  const specifier = isRecord(entry) ? entry.specifier : entry;
  return typeof specifier === "string" && /^\.{1,2}(?:\/|\\)/u.test(specifier)
    ? [specifier]
    : [];
};

const localPaths = (entry: unknown): string[] =>
  isRecord(entry) && Array.isArray(entry.jsPlugins)
    ? entry.jsPlugins.flatMap(localPlugin)
    : [];

/** Literal paths resolve from the authored config, including in overrides. */
export const relativeJsPlugins = (table: ToolTable): string[] => [
  ...localPaths(table),
  ...(Array.isArray(table.overrides)
    ? table.overrides.flatMap(localPaths)
    : []),
];

export const isTypeAwareOff = (table: ToolTable | undefined): boolean =>
  table !== undefined &&
  isRecord(table.options) &&
  table.options.typeAware === false;
