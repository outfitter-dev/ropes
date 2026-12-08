import path from "node:path";

import { z } from "zod";

import type { Finding } from "../../contracts/finding.ts";

const ActionlintItemSchema = z.object({
  column: z.number().int().nonnegative(),
  end_column: z.number().int().nonnegative().optional(),
  filepath: z.string().min(1),
  kind: z.string().min(1),
  line: z.number().int().nonnegative(),
  message: z.string().min(1),
});

const ActionlintOutputSchema = z.array(ActionlintItemSchema);

export type ParseActionlintResult =
  | {
      readonly findingsByPath: ReadonlyMap<string, Finding[]>;
      readonly ok: true;
    }
  | { readonly ok: false; readonly reason: string };

const normalizePath = (root: string, rawPath: string): string => {
  const rel = path.isAbsolute(rawPath) ? path.relative(root, rawPath) : rawPath;
  return rel.replaceAll("\\", "/").replace(/^\.\//u, "");
};

/** Parses `actionlint -format '{{json .}}'` JSON output fail-closed. */
export const parseActionlintOutput = (
  stdout: string,
  root: string,
  source = "actionlint"
): ParseActionlintResult => {
  const trimmed = stdout.trim();
  if (trimmed === "") {
    return { findingsByPath: new Map(), ok: true };
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      reason: `actionlint output was not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const parsed = ActionlintOutputSchema.safeParse(decoded);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "actionlint JSON output did not match the expected schema",
    };
  }
  const findingsByPath = new Map<string, Finding[]>();
  for (const item of parsed.data) {
    const file = normalizePath(root, item.filepath);
    const list = findingsByPath.get(file) ?? [];
    const line = Math.max(1, item.line);
    const column = Math.max(1, item.column);
    const endColumn =
      item.end_column !== undefined && item.end_column >= column
        ? item.end_column
        : undefined;
    list.push({
      fixable: false,
      message: item.message,
      path: file,
      range: {
        ...(endColumn === undefined
          ? {}
          : { end: { column: endColumn, line } }),
        start: { column, line },
      },
      rule: item.kind,
      severity: "error",
      source,
    });
    findingsByPath.set(file, list);
  }
  return { findingsByPath, ok: true };
};
