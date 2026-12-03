import { Glob } from "bun";

import type { PluginRule } from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

const record = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input);

const level = (value: unknown): unknown => {
  if (!Array.isArray(value)) {
    return value;
  }
  const values: unknown[] = value;
  return values[0];
};
const matches = (patterns: unknown, fixture: string) =>
  Array.isArray(patterns) &&
  patterns.some((value) => {
    if (typeof value !== "string") {
      return false;
    }
    let pattern = value;
    if (value.startsWith("./")) {
      pattern = value.slice(2);
    } else if (!value.includes("/")) {
      pattern = `**/${value}`;
    }
    return new Glob(pattern).match(fixture);
  });

const active = (value: unknown) =>
  value === "error" || value === "warn" || value === 1 || value === 2;

/** Follow literal root/override levels for the selected generated fixture path. */
export const configEnables = (
  file: SourceFile | undefined,
  rule: PluginRule,
  fixture: string
): boolean => {
  if (file === undefined) {
    return false;
  }
  let config: unknown;
  try {
    config = JSON.parse(file.content);
  } catch {
    return false;
  }
  if (
    rule.pluginExport === undefined ||
    !record(config) ||
    !Array.isArray(config.jsPlugins) ||
    !config.jsPlugins.includes(rule.pluginExport)
  ) {
    return false;
  }
  if (config.extends !== undefined || config.ignorePatterns !== undefined) {
    return false;
  }
  let setting: unknown = record(config.rules)
    ? config.rules[rule.id]
    : undefined;
  for (const override of Array.isArray(config.overrides)
    ? config.overrides
    : []) {
    if (
      !record(override) ||
      !Array.isArray(override.files) ||
      !record(override.rules)
    ) {
      continue;
    }
    if (
      matches(override.files, fixture) &&
      !matches(override.excludeFiles, fixture)
    ) {
      setting = override.rules[rule.id] ?? setting;
    }
  }
  return active(level(setting));
};
