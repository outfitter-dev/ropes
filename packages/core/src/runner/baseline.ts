import type { BaselineSummary, OverRecord } from "../contracts/baseline.ts";
import { toolOwned, UNPARSED_RULE } from "../contracts/enforcement.ts";
import type { Finding } from "../contracts/finding.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";

export interface Held {
  readonly steps: StepResult[];
  readonly summary?: BaselineSummary;
}

const PROJECT_IN_RECORD = / \((?:[^)]+)\)$/u;

/**
 * The rule of a finding as the record names it. A project step keeps its
 * project, so one project's count cannot hold another project's findings.
 */
export const recordedRule = (
  finding: Pick<Finding, "rule" | "source">,
  project?: string
): string => {
  const named = `${finding.source}/${finding.rule}`;
  return project === undefined ? named : `${named} (${project})`;
};

/** The adapter a recorded rule belongs to. */
export const recordedTool = (key: string): string =>
  key.slice(0, key.indexOf("/"));

/** The finding rule id inside a recorded key, without a project suffix. */
export const recordedRuleId = (key: string): string => {
  const named = key.replace(PROJECT_IN_RECORD, "");
  return named.slice(named.indexOf("/") + 1);
};

const groupKey = (path: string, rule: string): string => `${path}\0${rule}`;

/**
 * Whether a rule is one Ropes ships. Only for those does the plan say that
 * the rule ran. For any other rule, Ropes knows what the tool reported and
 * not why.
 */
export const shippedBy =
  (plan: Plan): ((tool: string, rule: string) => boolean) =>
  (tool, rule) =>
    (plan.rules ?? []).some(
      (pack) =>
        pack.adapter === tool && pack.rules.some(({ id }) => id === rule)
    );

/**
 * Whether a rule was evaluated on a file. A check that did not complete, a
 * tool that could not read the file, and a shipped rule that was off say
 * nothing about what is fixed.
 */
export const checkedBy = (
  plan: Plan,
  steps: readonly StepResult[]
): ((tool: string, file: string, rule: string) => boolean) => {
  const unfinished = new Set(
    steps.flatMap((step) =>
      step.status === "incomplete" ? [step.adapter] : []
    )
  );
  const unread = new Set(
    steps.flatMap((step) =>
      step.findings
        .filter((finding) => finding.rule === UNPARSED_RULE)
        .map((finding) => groupKey(finding.path, step.adapter))
    )
  );
  const shipped = shippedBy(plan);
  return (tool, file, rule) =>
    !unfinished.has(tool) &&
    !unread.has(groupKey(file, tool)) &&
    (!shipped(tool, rule) ||
      plan.batches.some(
        (batch) =>
          batch.adapter === tool && batch.rules?.includes(rule) === true
      ));
};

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
  for (const step of steps) {
    for (const finding of step.findings) {
      if (toolOwned(finding.rule)) {
        const key = groupKey(finding.path, recordedRule(finding, step.project));
        found.set(key, (found.get(key) ?? 0) + 1);
        if (finding.enforcement?.level !== "advisory") {
          blocking.set(key, (blocking.get(key) ?? 0) + 1);
        }
      }
    }
  }
  const ran = checkedBy(plan, steps);
  const within = new Set<string>();
  const over: OverRecord[] = [];
  let fixed = 0;
  let held = 0;
  for (const planned of plan.paths) {
    for (const [rule, recorded] of Object.entries(planned.baseline ?? {})) {
      const key = groupKey(planned.path, rule);
      const count = blocking.get(key) ?? 0;
      const tool = recordedTool(rule);
      if (count > recorded) {
        over.push({ found: count, path: planned.path, recorded, rule });
      } else if (count > 0) {
        within.add(key);
        held += count;
      }
      const seen = found.get(key) ?? 0;
      if (
        seen < recorded &&
        planned.steps.some((step) => step.adapter === tool) &&
        ran(tool, planned.path, recordedRuleId(rule))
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
        within.has(groupKey(finding.path, recordedRule(finding, step.project)))
          ? {
              ...finding,
              enforcement: {
                level: "advisory" as const,
                source: {
                  file: baseline.file,
                  key: recordedRule(finding, step.project),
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
