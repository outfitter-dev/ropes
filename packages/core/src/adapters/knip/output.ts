import { z } from "zod";

import type { Finding } from "../../contracts/finding.ts";

const IssueItemSchema = z.union([
  z.string().min(1),
  z.object({
    col: z.number().int().min(1).optional(),
    line: z.number().int().min(1).optional(),
    name: z.string().min(1),
  }),
]);

type IssueItem = z.infer<typeof IssueItemSchema>;

const IssueFileSchema = z.object({
  binaries: z.array(IssueItemSchema).optional(),
  catalog: z.array(IssueItemSchema).optional(),
  dependencies: z.array(IssueItemSchema).optional(),
  devDependencies: z.array(IssueItemSchema).optional(),
  duplicates: z
    .array(z.union([IssueItemSchema, z.array(IssueItemSchema)]))
    .optional(),
  enumMembers: z.array(IssueItemSchema).optional(),
  exports: z.array(IssueItemSchema).optional(),
  file: z.string().min(1),
  files: z.array(IssueItemSchema).optional(),
  namespaceMembers: z.array(IssueItemSchema).optional(),
  nsExports: z.array(IssueItemSchema).optional(),
  nsTypes: z.array(IssueItemSchema).optional(),
  optionalPeerDependencies: z.array(IssueItemSchema).optional(),
  types: z.array(IssueItemSchema).optional(),
  unlisted: z.array(IssueItemSchema).optional(),
  unresolved: z.array(IssueItemSchema).optional(),
});

const KnipReportSchema = z.object({
  files: z.array(z.string().min(1)).optional(),
  issues: z.array(IssueFileSchema),
});

interface CategorySpec {
  readonly key: keyof Omit<
    z.infer<typeof IssueFileSchema>,
    "duplicates" | "file"
  >;
  readonly label: string;
  readonly rule: string;
}

const CATEGORIES: readonly CategorySpec[] = [
  { key: "files", label: "Unused file", rule: "unused-file" },
  {
    key: "dependencies",
    label: "Unused dependency",
    rule: "unused-dependency",
  },
  {
    key: "devDependencies",
    label: "Unused devDependency",
    rule: "unused-dev-dependency",
  },
  {
    key: "optionalPeerDependencies",
    label: "Unused optional peer dependency",
    rule: "unused-optional-peer-dependency",
  },
  {
    key: "unlisted",
    label: "Unlisted dependency",
    rule: "unlisted-dependency",
  },
  { key: "binaries", label: "Unlisted binary", rule: "unlisted-binary" },
  { key: "unresolved", label: "Unresolved import", rule: "unresolved-import" },
  { key: "exports", label: "Unused export", rule: "unused-export" },
  {
    key: "nsExports",
    label: "Unused namespace export",
    rule: "unused-ns-export",
  },
  { key: "types", label: "Unused exported type", rule: "unused-type" },
  {
    key: "nsTypes",
    label: "Unused namespace type",
    rule: "unused-ns-type",
  },
  {
    key: "enumMembers",
    label: "Unused enum member",
    rule: "unused-enum-member",
  },
  {
    key: "namespaceMembers",
    label: "Unused namespace member",
    rule: "unused-namespace-member",
  },
  {
    key: "catalog",
    label: "Unused catalog entry",
    rule: "unused-catalog-entry",
  },
];

export const normalizePath = (file: string): string =>
  file.replaceAll("\\", "/").replace(/^\.\//u, "");

const itemToFinding = (
  file: string,
  spec: CategorySpec,
  item: IssueItem,
  source: string
): Finding => {
  const name = typeof item === "string" ? item : item.name;
  const line = typeof item === "string" ? 1 : (item.line ?? 1);
  const column = typeof item === "string" ? 1 : (item.col ?? 1);
  return {
    fixable: false,
    message: `${spec.label}: ${name}`,
    path: file,
    range: { start: { column, line } },
    rule: spec.rule,
    severity: "error",
    source,
  };
};

export type ParsedKnip =
  | { readonly ok: true; readonly findings: readonly Finding[] }
  | { readonly ok: false; readonly message: string };

/** Parses Knip `--reporter json` stdout into typed Ropes findings. */
export const parseKnipOutput = (stdout: string, source: string): ParsedKnip => {
  const trimmed = stdout.trim();
  if (trimmed === "") {
    return { message: "knip produced empty output", ok: false };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return {
      message: "knip printed output Ropes cannot parse as JSON",
      ok: false,
    };
  }
  const parsed = KnipReportSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      message:
        "knip printed JSON that does not match the expected report schema",
      ok: false,
    };
  }
  const findings: Finding[] = [];
  for (const unusedFile of parsed.data.files ?? []) {
    const file = normalizePath(unusedFile);
    findings.push({
      fixable: false,
      message: `Unused file: ${file}`,
      path: file,
      range: { start: { column: 1, line: 1 } },
      rule: "unused-file",
      severity: "error",
      source,
    });
  }
  for (const entry of parsed.data.issues) {
    const file = normalizePath(entry.file);
    for (const spec of CATEGORIES) {
      for (const item of entry[spec.key] ?? []) {
        findings.push(itemToFinding(file, spec, item, source));
      }
    }
    for (const dup of entry.duplicates ?? []) {
      const group = Array.isArray(dup) ? dup : [dup];
      const names = group.map((item) =>
        typeof item === "string" ? item : item.name
      );
      const [first] = group;
      const line =
        first !== undefined && typeof first !== "string"
          ? (first.line ?? 1)
          : 1;
      const column =
        first !== undefined && typeof first !== "string" ? (first.col ?? 1) : 1;
      findings.push({
        fixable: false,
        message: `Duplicate export: ${names.join(", ")}`,
        path: file,
        range: { start: { column, line } },
        rule: "duplicate-export",
        severity: "error",
        source,
      });
    }
  }
  return { findings, ok: true };
};
