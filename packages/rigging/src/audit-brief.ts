import type { AuditBriefReview } from "./audit-source-text.ts";
import type { Finding } from "./types.ts";

export interface AuditBriefItem {
  readonly count: number;
  readonly paths: readonly string[];
  readonly prompt: string;
  readonly rule: string;
}

export interface AuditBrief {
  readonly items: readonly AuditBriefItem[];
  readonly root: string;
  readonly schemaVersion: 1;
  readonly totalFindings: number;
}

const promptFor = (rule: string): string => {
  if (rule === "rigging/source-text-test") {
    return "Verify whether the source-text convention belongs in a lint rule; before retiring any test, demonstrate that the replacement catches the same invalid inputs, or record a reviewed [[rigging.acknowledgments]] entry.";
  }
  if (rule === "rigging/recurring-suppression-reason") {
    return "Review the recurring suppression cluster to decide whether the rule, its scope, or the underlying API should change, or record a reviewed [[rigging.acknowledgments]] entry.";
  }
  return "Inspect the flagged check-placement finding and record any replacement evidence before modifying existing guards.";
};

const inlineCode = (value: string): string => {
  const runs = value.match(/`+/gu) ?? [];
  if (runs.length === 0) {
    return `\`${value}\``;
  }
  const width = Math.max(...runs.map((run) => run.length)) + 1;
  const fence = "`".repeat(width);
  return `${fence} ${value} ${fence}`;
};

const unknownReason = (
  unknown: NonNullable<AuditBriefReview["sourceTextTests"][number]["unknown"]>
): string => {
  if (unknown === "source-unavailable") {
    return "source file unavailable";
  }
  if (unknown === "read-call-unmatched") {
    return "reported read call unmatched";
  }
  if (unknown === "read-kind-unknown") {
    return "read form outside the bounded model";
  }
  if (unknown === "read-outside-test") {
    return "read outside a recognized test callback";
  }
  if (unknown === "no-supported-consumer") {
    return "no supported consumer found in the read's test and function scope";
  }
  return "no direct consumer evidence; listed consumers are inferred only";
};

/**
 * Tier 3 audit brief builder. Stays strictly in `@ropes/rigging` (never imported
 * by `@ropes/core`) so core remains deterministic and free of audit orchestration.
 */
export const buildAuditBrief = (
  root: string,
  findings: readonly Finding[]
): AuditBrief => {
  const byRule = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const finding of findings) {
    const paths = byRule.get(finding.rule) ?? new Set<string>();
    paths.add(finding.path);
    byRule.set(finding.rule, paths);
    counts.set(finding.rule, (counts.get(finding.rule) ?? 0) + 1);
  }
  const items: AuditBriefItem[] = [...byRule.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([rule, paths]) => ({
      count: counts.get(rule) ?? 0,
      paths: [...paths].toSorted(),
      prompt: promptFor(rule),
      rule,
    }));
  return {
    items,
    root,
    schemaVersion: 1,
    totalFindings: findings.length,
  };
};

/** Renders a PR-ready Markdown summary for Tier 3 review and Forge surfacing. */
export const renderAuditBriefMarkdown = (
  brief: AuditBrief,
  review?: AuditBriefReview
): string => {
  if (brief.items.length === 0) {
    return "## Rigging Audit Brief\n\nNo check-placement or recurring-suppression items require review.\n";
  }
  const lines = [
    "## Rigging Audit Brief",
    "",
    `${brief.totalFindings} ${brief.totalFindings === 1 ? "finding" : "findings"} across ${brief.items.length} ${brief.items.length === 1 ? "rule" : "rules"}:`,
    "",
    "| Rule | Findings | Files | Review action |",
    "| --- | ---: | --- | --- |",
  ];
  for (const item of brief.items) {
    const sample = item.paths.slice(0, 5).map((file) => `\`${file}\``);
    const overflow =
      item.paths.length > 5 ? ` (+${item.paths.length - 5} more)` : "";
    lines.push(
      `| \`${item.rule}\` | ${item.count} | ${sample.join(", ")}${overflow} | ${item.prompt} |`
    );
  }
  if (review !== undefined && review.sourceTextTests.length > 0) {
    lines.push("", "### Source-text read review", "");
    for (const item of review.sourceTextTests) {
      const read = `${item.read.path}:${item.read.line}:${item.read.column}`;
      lines.push(
        `- Read evidence ${inlineCode(read)}; form: ${item.read.kind}`
      );
      for (const consumer of item.consumers) {
        const location = `${consumer.location.path}:${consumer.location.line}:${consumer.location.column}`;
        const label =
          consumer.kind === "evidence"
            ? "Consumer evidence"
            : "Inferred consumer (same test callback; data flow not proven)";
        lines.push(
          `  - ${label} ${inlineCode(location)}; matcher: ${consumer.matcher}`
        );
      }
      if (item.unknown !== null) {
        lines.push(
          `  - Consumer link unknown: ${unknownReason(item.unknown)}.`
        );
      }
    }
    lines.push(
      "",
      "Consumer evidence means a bounded matcher directly contains the reported read in the same function scope. Other matchers are inferred only when they follow the read in that same test and function; helper, nested-callback and module-level data flow remains unknown."
    );
  }
  lines.push("");
  return lines.join("\n");
};
