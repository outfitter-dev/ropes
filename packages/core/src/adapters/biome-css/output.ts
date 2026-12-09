import path from "node:path";

import { z } from "zod";

import { UNPARSED_RULE } from "../../contracts/enforcement.ts";
import type { Finding } from "../../contracts/finding.ts";

const PositionSchema = z.object({
  column: z.number().int().positive(),
  line: z.number().int().positive(),
});

const MessageSchema = z.union([
  z.string().min(1),
  z
    .array(z.object({ content: z.string() }))
    .min(1)
    .transform((parts) => parts.map((part) => part.content).join("")),
]);

const PathSchema = z.union([
  z.string().min(1),
  z.object({ file: z.string().min(1) }).transform((value) => value.file),
]);

const DiagnosticSchema = z.object({
  category: z.string().min(1),
  location: z
    .object({
      end: PositionSchema.optional(),
      path: PathSchema.optional(),
      start: PositionSchema.optional(),
    })
    .optional(),
  message: MessageSchema,
  severity: z.string().min(1),
});

const ReportSchema = z.object({
  diagnostics: z.array(DiagnosticSchema),
  summary: z
    .object({
      changed: z.number().int().nonnegative().optional(),
      diagnosticsNotPrinted: z.number().int().nonnegative().optional(),
      unchanged: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export type ParseBiomeCssResult =
  | {
      readonly findingsByPath: ReadonlyMap<string, Finding[]>;
      readonly ok: true;
      readonly processedFiles: number | undefined;
    }
  | { readonly ok: false; readonly reason: string };

const normalizePath = (root: string, rawPath: string): string => {
  const rel = path.isAbsolute(rawPath) ? path.relative(root, rawPath) : rawPath;
  return rel.replaceAll("\\", "/").replace(/^\.\//u, "");
};

const toSeverity = (raw: string): "error" | "warning" =>
  raw === "warning" || raw === "information" ? "warning" : "error";

const toFinding = (
  item: z.infer<typeof DiagnosticSchema>,
  root: string,
  source: string
): Finding | string => {
  const rawPath = item.location?.path;
  if (rawPath === undefined) {
    return `biome reported a diagnostic without a file path (${item.category}: ${item.message})`;
  }
  const file = normalizePath(root, rawPath);
  const start = item.location?.start ?? { column: 1, line: 1 };
  const end = item.location?.end;
  const isParse =
    item.category === "parse" || item.category.startsWith("parse/");
  return {
    fixable: false,
    message: item.message,
    ...(isParse ? { nativeRule: item.category } : {}),
    path: file,
    range: {
      ...(end === undefined ? {} : { end }),
      start,
    },
    rule: isParse ? UNPARSED_RULE : item.category,
    severity: toSeverity(item.severity),
    source,
  };
};

/** Parses `biome lint --reporter=json` output fail-closed. */
export const parseBiomeCssOutput = (
  stdout: string,
  root: string,
  source = "biome-css"
): ParseBiomeCssResult => {
  const trimmed = stdout.trim();
  if (trimmed === "") {
    return { ok: false, reason: "biome produced empty JSON output" };
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      reason: `biome output was not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const parsed = ReportSchema.safeParse(decoded);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "biome JSON output did not match the expected schema",
    };
  }
  const { summary } = parsed.data;
  if ((summary?.diagnosticsNotPrinted ?? 0) > 0) {
    return {
      ok: false,
      reason: `biome omitted ${summary?.diagnosticsNotPrinted} diagnostics from JSON output`,
    };
  }
  const findingsByPath = new Map<string, Finding[]>();
  for (const item of parsed.data.diagnostics) {
    const finding = toFinding(item, root, source);
    if (typeof finding === "string") {
      return { ok: false, reason: finding };
    }
    const list = findingsByPath.get(finding.path) ?? [];
    list.push(finding);
    findingsByPath.set(finding.path, list);
  }
  const processedFiles =
    summary !== undefined &&
    (summary.changed !== undefined || summary.unchanged !== undefined)
      ? (summary.changed ?? 0) + (summary.unchanged ?? 0)
      : undefined;
  return { findingsByPath, ok: true, processedFiles };
};
