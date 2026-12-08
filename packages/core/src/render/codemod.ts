import type { CodemodReport } from "../contracts/codemod.ts";

/** Renders a deterministic AST codemod report for human readers. */
export const renderCodemod = (report: CodemodReport): string => {
  if (report.outcome === "incomplete") {
    return `Codemod ${report.mode} (${report.ruleFile}) incomplete: ${report.reason ?? "unknown error"}`;
  }
  const lines = [
    `Codemod ${report.mode}: ${report.ruleFile} (${report.outcome})`,
    `Matched: ${report.matched}, transformed: ${report.transformed}, skipped: ${report.skipped}, remaining: ${report.remaining}`,
  ];
  if (report.changed.length > 0) {
    lines.push(
      `${report.mode === "dry-run" ? "Would change" : "Changed"} (${report.changed.length}): ${report.changed.join(", ")}`
    );
  }
  if (report.mode === "audit" && report.occurrences.length > 0) {
    for (const item of report.occurrences) {
      lines.push(
        `  ${item.file}:${item.line}:${item.column}  ${item.ruleId}  ${item.message}`
      );
    }
  }
  if (report.diff !== undefined && report.diff.trim() !== "") {
    lines.push("", report.diff.trimEnd());
  }
  return lines.join("\n");
};

export const renderCodemodJson = (report: CodemodReport): string =>
  JSON.stringify(report, null, 2);
