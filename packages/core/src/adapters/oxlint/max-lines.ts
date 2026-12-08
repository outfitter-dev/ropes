import path from "node:path";

import { BASELINE_FILE, BaselineFileSchema } from "../../contracts/baseline.ts";
import type { ToolTable } from "../../contracts/config.ts";

export interface MaxLinesConfig {
  readonly level: "error" | "warn";
  readonly max: number;
  readonly skipBlankLines: boolean;
  readonly skipComments: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseLevel = (raw: unknown): "error" | "warn" | null => {
  if (raw === "error" || raw === "deny" || raw === 2) {
    return "error";
  }
  if (raw === "warn" || raw === 1) {
    return "warn";
  }
  return null;
};

/** Parses flat `max-lines` rule settings from `[tools.oxlint]`. */
export const parseMaxLinesRule = (
  table: ToolTable | undefined
): MaxLinesConfig | null => {
  if (table === undefined || !isRecord(table.rules)) {
    return null;
  }
  const entry =
    table.rules["max-lines"] ?? table.rules["eslint/max-lines"] ?? undefined;
  if (entry === undefined) {
    return null;
  }
  if (typeof entry === "string" || typeof entry === "number") {
    const level = parseLevel(entry);
    return level === null
      ? null
      : { level, max: 300, skipBlankLines: false, skipComments: false };
  }
  if (!Array.isArray(entry) || entry.length === 0) {
    return null;
  }
  const level = parseLevel(entry[0]);
  if (level === null) {
    return null;
  }
  const second: unknown = entry[1];
  if (second === undefined) {
    return { level, max: 300, skipBlankLines: false, skipComments: false };
  }
  if (typeof second === "number" && Number.isInteger(second) && second >= 1) {
    return { level, max: second, skipBlankLines: false, skipComments: false };
  }
  if (isRecord(second)) {
    const max =
      typeof second.max === "number" &&
      Number.isInteger(second.max) &&
      second.max >= 1
        ? second.max
        : 300;
    return {
      level,
      max,
      skipBlankLines: second.skipBlankLines === true,
      skipComments: second.skipComments === true,
    };
  }
  return null;
};

export type BaselineCeilingsRead =
  | {
      readonly ok: true;
      readonly value: Readonly<Record<string, number>> | undefined;
    }
  | { readonly message: string; readonly ok: false };

/** Reads per-file `max-lines` ceilings from `.ropes/baseline.json` when present. */
export const readBaselineMaxLines = async (
  root: string
): Promise<BaselineCeilingsRead> => {
  const file = Bun.file(path.join(root, BASELINE_FILE));
  if (!(await file.exists())) {
    return { ok: true, value: undefined };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch (error) {
    return {
      message: `${BASELINE_FILE} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ok: false,
    };
  }
  const parsed = BaselineFileSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      message: `${BASELINE_FILE} does not match the supported baseline contract.`,
      ok: false,
    };
  }
  return { ok: true, value: parsed.data.ceilings?.["max-lines"] };
};

const escapeLiteralGlob = (file: string): string => {
  const escaped = file.replaceAll(/[\\[\]*?{}()!]/gu, "\\$&");
  return escaped.includes("/") ? escaped : `./${escaped}`;
};

/**
 * Merges per-file `max-lines` ceiling overrides into `[tools.oxlint]` for
 * files whose recorded ceiling exceeds the flat repository threshold.
 */
export const mergeMaxLinesCeilings = (
  table: ToolTable | undefined,
  ceilings: Readonly<Record<string, number>> | undefined
): ToolTable | undefined => {
  const flat = parseMaxLinesRule(table);
  if (flat === null || ceilings === undefined) {
    return table;
  }
  const active = Object.entries(ceilings)
    .filter(([, limit]) => limit > flat.max)
    .toSorted(([a], [b]) => a.localeCompare(b));
  if (active.length === 0) {
    return table;
  }
  const rawOverrides = table?.overrides;
  const existingOverrides: unknown[] = Array.isArray(rawOverrides)
    ? rawOverrides.map((entry: unknown) => entry)
    : [];
  const ceilingOverrides = active.map(([file, limit]) => ({
    files: [escapeLiteralGlob(file)],
    rules: {
      "max-lines": [
        flat.level,
        {
          max: limit,
          ...(flat.skipBlankLines ? { skipBlankLines: true } : {}),
          ...(flat.skipComments ? { skipComments: true } : {}),
        },
      ],
    },
  }));
  return {
    ...table,
    overrides: [...existingOverrides, ...ceilingOverrides],
  };
};
