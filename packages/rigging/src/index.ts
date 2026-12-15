import { stat } from "node:fs/promises";
import path from "node:path";

import { readSources } from "./files.ts";
import type { JavaScriptRuleEvidence } from "./javascript-types.ts";
import { inspectJavaScript } from "./javascript.ts";
import { ruleScopes } from "./rules-config.ts";
import { inspectRules } from "./rules.ts";
import { inspectSourceTextTests } from "./source-text-tests.ts";
import { inspectSuppressionClusters } from "./suppression-clusters.ts";
import { inspectSuppressions } from "./suppressions.ts";
import type { Finding, SourceFile } from "./types.ts";

export { buildAuditBrief, renderAuditBriefMarkdown } from "./audit-brief.ts";
export { buildAuditBriefReview } from "./audit-source-text.ts";
export { renderSourceTextAcknowledgmentReviewMarkdown } from "./source-text-acknowledgment-markdown.ts";
export { reviewSourceTextAcknowledgment } from "./source-text-acknowledgment-review.ts";
export type { AuditBrief, AuditBriefItem } from "./audit-brief.ts";
export type {
  AuditBriefReview,
  AuditConsumer,
  AuditLocation,
  SourceTextAuditItem,
} from "./audit-source-text.ts";
export type {
  SourceTextAcknowledgment,
  SourceTextAcknowledgmentReview,
  SourceTextAcknowledgmentUnknown,
  SourceTextAssertionCategory,
  SourceTextAssertionDelta,
} from "./source-text-acknowledgment-review.ts";
export type { Finding, SourceFile } from "./types.ts";

export interface Report {
  schemaVersion: 1;
  root: string;
  outcome: "clean" | "findings" | "incomplete";
  findings: Finding[];
  coverage: {
    filesRead: number;
    javascriptRules: JavaScriptRuleEvidence[];
    rules: string[];
    suppressions: string[];
    skipped: string[];
    limitations: string[];
  };
  errors: { path: string; message: string }[];
}

export interface InspectFilesOptions {
  /** Minimum occurrences of the same normalized reason before flagging a cluster. */
  readonly clusteringThreshold?: number;
}

const directoriesOf = (paths: readonly string[]): string[] => {
  const dirs = new Set<string>([""]);
  for (const file of paths) {
    let dir = path.posix.dirname(file);
    while (dir !== "." && dir !== "") {
      dirs.add(dir);
      dir = path.posix.dirname(dir);
    }
  }
  return [...dirs].toSorted();
};

const existingConfiguredDirs = async (
  absoluteRoot: string,
  paths: readonly string[],
  files: readonly SourceFile[]
): Promise<string[]> => {
  const dirs = new Set<string>(directoriesOf(paths));
  const scopes = ruleScopes([...files], {
    errors: [],
    findings: [],
    inspected: [],
  });
  const candidates = new Set<string>();
  for (const scope of scopes) {
    for (const dir of [
      ...scope.requiredDirs,
      ...scope.rules,
      ...scope.cases.map(({ folder }) => folder),
    ]) {
      const normalized = dir
        .replaceAll("\\", "/")
        .replaceAll(/^\/+|\/+$/gu, "");
      if (normalized !== "" && !dirs.has(normalized)) {
        candidates.add(normalized);
      }
    }
  }
  await Promise.all(
    [...candidates].map(async (rel) => {
      const info = await stat(path.join(absoluteRoot, rel)).catch(() => null);
      if (info?.isDirectory() === true) {
        dirs.add(rel);
      }
    })
  );
  return [...dirs].toSorted();
};
export const inspectFiles = async (
  root: string,
  paths: readonly string[],
  options: InspectFilesOptions = {}
): Promise<Report> => {
  const absolute = path.resolve(root);
  const files: SourceFile[] = [];
  const readErrors: { path: string; message: string }[] = [];
  const uniquePaths = [...new Set(paths)].toSorted();
  await Promise.all(
    uniquePaths.map(async (rel) => {
      try {
        const content = await Bun.file(path.join(absolute, rel)).text();
        files.push({ content, path: rel });
      } catch (error) {
        readErrors.push({
          message: error instanceof Error ? error.message : "Cannot read file.",
          path: rel,
        });
      }
    })
  );
  files.sort((a, b) => a.path.localeCompare(b.path));
  const directories = await existingConfiguredDirs(
    absolute,
    uniquePaths,
    files
  );
  const rules = inspectRules(files, directories);
  const javascript = inspectJavaScript(files);
  const suppressions = inspectSuppressions(files);
  const sourceTextTests = inspectSourceTextTests(files);
  const clusters = inspectSuppressionClusters(
    files,
    options.clusteringThreshold
  );
  const findings = [
    ...rules.findings,
    ...javascript.findings,
    ...suppressions.findings,
    ...sourceTextTests.findings,
    ...clusters.findings,
  ].toSorted(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.line - b.line ||
      a.column - b.column ||
      a.rule.localeCompare(b.rule)
  );
  const errors = [
    ...readErrors,
    ...rules.errors,
    ...javascript.errors,
    ...suppressions.errors,
  ].toSorted(
    (a, b) => a.path.localeCompare(b.path) || a.message.localeCompare(b.message)
  );
  let outcome: Report["outcome"] = "clean";
  if (findings.length > 0) {
    outcome = "findings";
  }
  if (errors.length > 0) {
    outcome = "incomplete";
  }
  return {
    coverage: {
      filesRead: files.length,
      javascriptRules: javascript.rules,
      limitations: [
        "Inspected explicit caller-supplied file list without an additional repository walk.",
      ],
      rules: [...rules.inspected, ...javascript.inspected].toSorted(),
      skipped: [],
      suppressions: suppressions.inspected,
    },
    errors,
    findings,
    outcome,
    root: absolute,
    schemaVersion: 1,
  };
};

/** Inspect repository data. Rules and test cases are read, never executed. */
export const inspect = async (root: string): Promise<Report> => {
  const absolute = path.resolve(root);
  const sources = await readSources(absolute);
  const rules = inspectRules(sources.files, sources.directories);
  const javascript = inspectJavaScript(sources.files);
  const suppressions = inspectSuppressions(sources.files);
  const findings = [
    ...rules.findings,
    ...javascript.findings,
    ...suppressions.findings,
  ].toSorted(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.line - b.line ||
      a.column - b.column ||
      a.rule.localeCompare(b.rule)
  );
  const errors = [
    ...sources.errors,
    ...rules.errors,
    ...javascript.errors,
    ...suppressions.errors,
  ].toSorted(
    (a, b) => a.path.localeCompare(b.path) || a.message.localeCompare(b.message)
  );
  let outcome: Report["outcome"] = "clean";
  if (findings.length > 0) {
    outcome = "findings";
  }
  if (errors.length > 0) {
    outcome = "incomplete";
  }
  return {
    coverage: {
      filesRead: sources.files.length,
      javascriptRules: javascript.rules,
      limitations: [
        ...(javascript.rules.length === 0
          ? [
              "Zero supported JavaScript rule registrations discovered. Undiscovered plugins have unknown coverage.",
            ]
          : []),
        "Rule inspection covers discovered ast-grep YAML rules and declared cases. Public oxlint plugin registrations and a bounded literal consumer harness are inspected as declaration evidence; other JavaScript plugin and harness forms remain unknown.",
        "Suppression inspection covers TypeScript/JavaScript comments and CommonMark HTML comments. Other languages and Markdown dialect extensions are outside this version's inspection.",
        "Ignored directories and symbolic links are listed under skipped. Source files are read independently of repository ignore configuration.",
        "Examples are checked for presence. Running rules and their cases belongs to the repository's test command.",
      ],
      rules: [...rules.inspected, ...javascript.inspected].toSorted(),
      skipped: sources.skipped,
      suppressions: suppressions.inspected,
    },
    errors,
    findings,
    outcome,
    root: absolute,
    schemaVersion: 1,
  };
};
