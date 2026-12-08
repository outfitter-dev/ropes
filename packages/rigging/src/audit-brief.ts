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
    return "Verify whether the source-text convention belongs in a lint rule; before retiring any test, demonstrate that the replacement catches the same invalid inputs.";
  }
  if (rule === "rigging/recurring-suppression-reason") {
    return "Review the recurring suppression cluster to decide whether the rule, its scope, or the underlying API should change.";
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
