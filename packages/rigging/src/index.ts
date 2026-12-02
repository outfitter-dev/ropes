import path from "node:path";

import { readSources } from "./files.ts";
import { inspectRules } from "./rules.ts";
import { inspectSuppressions } from "./suppressions.ts";
import type { Finding } from "./types.ts";

export type { Finding, SourceFile } from "./types.ts";

export interface Report {
  schemaVersion: 1;
  root: string;
  outcome: "clean" | "findings" | "incomplete";
  findings: Finding[];
  coverage: {
    filesRead: number;
    rules: string[];
    suppressions: string[];
    skipped: string[];
    limitations: string[];
  };
  errors: { path: string; message: string }[];
}

/** Inspect repository data. Rules and test cases are read, never executed. */
export const inspect = async (root: string): Promise<Report> => {
  const absolute = path.resolve(root);
  const sources = await readSources(absolute);
  const rules = inspectRules(sources.files, sources.directories);
  const suppressions = inspectSuppressions(sources.files);
  const findings = [...rules.findings, ...suppressions.findings].toSorted(
    (a, b) =>
      a.path.localeCompare(b.path) ||
      a.line - b.line ||
      a.column - b.column ||
      a.rule.localeCompare(b.rule)
  );
  const errors = [
    ...sources.errors,
    ...rules.errors,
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
      limitations: [
        "Rule inspection covers discovered ast-grep YAML rules and declared cases. JavaScript lint plugins are outside this version's rule inspection.",
        "Suppression inspection covers TypeScript/JavaScript comments and CommonMark HTML comments. Other languages and Markdown dialect extensions are outside this version's inspection.",
        "Ignored directories and symbolic links are listed under skipped. Source files are read independently of repository ignore configuration.",
        "Examples are checked for presence. Running rules and their cases belongs to the repository's test command.",
      ],
      rules: rules.inspected,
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
