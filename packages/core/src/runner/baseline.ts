import type { BaselineSummary, OverRecord } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import type { Finding } from "../contracts/finding.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";

export interface Held {
  readonly steps: StepResult[];
  readonly summary?: BaselineSummary;
}

/** The rule of a finding as the record names it. */
const ruleKey = (finding: Finding): string =>
  `${finding.source}/${finding.rule}`;

const groupKey = (path: string, rule: string): string => `${path}\0${rule}`;

/**
 * Applies the record once every finding has its level. Counts need a file's
 * whole set of findings, so this runs after enforcement. A file at or under
 * its count for a rule has those findings reported as advisory. A file over
 * its count keeps every finding of the rule blocking, because nothing says
 * which one is new. A rule the config already holds at advisory is left
 * alone.
 */
export const hold = (plan: Plan, steps: readonly StepResult[]): Held => {
  const { baseline } = plan;
  if (baseline === undefined) {
    return { steps: [...steps] };
  }
  const found = new Map<string, number>();
  const blocking = new Map<string, number>();
  for (const finding of steps.flatMap((step) => step.findings)) {
    if (toolOwned(finding.rule)) {
      const key = groupKey(finding.path, ruleKey(finding));
      found.set(key, (found.get(key) ?? 0) + 1);
      if (finding.enforcement?.level !== "advisory") {
        blocking.set(key, (blocking.get(key) ?? 0) + 1);
      }
    }
  }
  // A check that did not complete says nothing about what is fixed.
  const unfinished = new Set(
    steps.flatMap((step) =>
      step.status === "incomplete" ? [step.adapter] : []
    )
  );
  const within = new Set<string>();
  const over: OverRecord[] = [];
  let fixed = 0;
  let held = 0;
  for (const planned of plan.paths) {
    for (const [rule, recorded] of Object.entries(planned.baseline ?? {})) {
      const key = groupKey(planned.path, rule);
      const count = blocking.get(key) ?? 0;
      const tool = rule.slice(0, rule.indexOf("/"));
      if (count > recorded) {
        over.push({ found: count, path: planned.path, recorded, rule });
      } else if (count > 0) {
        within.add(key);
        held += count;
      }
      const seen = found.get(key) ?? 0;
      if (
        seen < recorded &&
        !unfinished.has(tool) &&
        planned.steps.some((step) => step.adapter === tool)
      ) {
        fixed += recorded - seen;
      }
    }
  }
  return {
    steps: steps.map((step) => ({
      ...step,
      findings: step.findings.map((finding) =>
        finding.enforcement?.level !== "advisory" &&
        within.has(groupKey(finding.path, ruleKey(finding)))
          ? {
              ...finding,
              enforcement: {
                level: "advisory" as const,
                source: {
                  file: baseline.file,
                  key: ruleKey(finding),
                  kind: "file" as const,
                },
              },
            }
          : finding
      ),
    })),
    summary: { fixed, held, over },
  };
};
