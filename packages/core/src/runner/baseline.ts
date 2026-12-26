import { parseRecordedKey, recordedKey } from "../contracts/baseline.ts";
import type {
  BaselineSummary,
  OverRecord,
  Recorded,
} from "../contracts/baseline.ts";
import { toolOwned, UNPARSED_RULE } from "../contracts/enforcement.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import {
  countsByKey,
  planned as plannedFor,
  ruleOf,
  sharesOf,
  splitRule,
  tally,
} from "./baseline-keys.ts";

export interface Held {
  readonly steps: StepResult[];
  readonly summary?: BaselineSummary;
}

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

/** Naming a finding no count covers does not matter to a run. */
const unnamed = (): boolean => false;

/**
 * Applies the record once every finding has its level. Counts need a file's
 * whole set of findings, so this runs after enforcement. A file at or under
 * its count for a rule has those findings reported as advisory. A file over
 * its count keeps every finding of the rule blocking, because nothing says
 * which one is new. Where a count names a project, that holds for the
 * findings of the project alone. A rule the config already holds at advisory
 * is left alone.
 */
export const hold = (plan: Plan, steps: readonly StepResult[]): Held => {
  const { baseline } = plan;
  if (baseline === undefined) {
    return { steps: [...steps] };
  }
  const found = tally(steps, (finding) => toolOwned(finding.rule));
  const blocking = tally(
    steps,
    (finding) =>
      toolOwned(finding.rule) && finding.enforcement?.level !== "advisory"
  );
  const ran = checkedBy(plan, steps);
  /** The key each held group of findings is reported under. */
  const within = new Map<string, string>();
  const over: OverRecord[] = [];
  let fixed = 0;
  let held = 0;
  for (const planned of plan.paths) {
    const { path } = planned;
    const recorded: Recorded = planned.baseline ?? {};
    const counted = countsByKey(recorded, blocking.get(path), unnamed);
    const seen = countsByKey(recorded, found.get(path), unnamed);
    for (const [key, allowed] of Object.entries(recorded)) {
      const count = counted.get(key) ?? 0;
      if (count > allowed) {
        over.push({ found: count, path, recorded: allowed, rule: key });
      }
      const left = seen.get(key) ?? 0;
      const { rule } = parseRecordedKey(key);
      const { id, tool } = splitRule(rule);
      if (left < allowed && plannedFor(planned, key) && ran(tool, path, id)) {
        fixed += allowed - left;
      }
    }
    for (const [rule, projects] of blocking.get(path) ?? []) {
      for (const [project, count] of projects) {
        const shares = sharesOf(recorded, rule, project, count, false);
        if (
          shares.every(
            ({ key }) => (counted.get(key) ?? 0) <= (recorded[key] ?? 0)
          )
        ) {
          within.set(
            groupKey(path, recordedKey(rule, project)),
            shares.at(-1)?.key ?? rule
          );
          held += count;
        }
      }
    }
  }
  return {
    steps: steps.map((step) => ({
      ...step,
      findings: step.findings.map((finding) => {
        const key = within.get(
          groupKey(finding.path, recordedKey(ruleOf(finding), step.project))
        );
        return finding.enforcement?.level === "advisory" || key === undefined
          ? finding
          : {
              ...finding,
              enforcement: {
                level: "advisory" as const,
                source: { file: baseline.file, key, kind: "file" as const },
              },
            };
      }),
    })),
    summary: { fixed, held, over },
  };
};
