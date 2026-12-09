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
    return "At each reported file, trace the read to the assertion that uses it. A fixture read and a text matcher elsewhere in the file may be unrelated. Identify what would break if the assertion disappeared. Keep behavioral and shipped-artifact checks. For a static convention, compare the existing assertion and proposed rule on the same files and allowed and rejected examples. Preserve any uncovered assertion. A reviewed acknowledgment records why a finding may stay; it does not prove replacement coverage.";
  }
  if (rule === "rigging/recurring-suppression-reason") {
    return "Review the recurring suppression cluster to decide whether the rule, its scope, or the underlying API should change, or record a reviewed [[rigging.acknowledgments]] entry.";
  }
  return "Inspect the flagged check-placement finding and record any replacement evidence before modifying existing guards.";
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
export const renderAuditBriefMarkdown = (brief: AuditBrief): string => {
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
  lines.push("");
  return lines.join("\n");
};
