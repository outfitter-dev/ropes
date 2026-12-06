import {
  ANY_RULE,
  ENFORCEMENT_PREFIX,
  EnforcementLevelSchema,
  OWN_RULE_PREFIX,
  UNPARSED_RULE,
  toolRuleKey,
} from "../contracts/enforcement.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import { DRIFT_RULE } from "./facts.ts";

/**
 * A level set for a tool reaches only the tool's own rules. A file the tool
 * could not parse was not checked, and a report Ropes makes about a tool
 * (a conflicting fix, settings that disagree) is no rule of that tool. Both
 * stay blocking unless the config names them by their own rule ID.
 */
const toolOwned = (rule: string): boolean =>
  rule !== UNPARSED_RULE &&
  !rule.startsWith(OWN_RULE_PREFIX) &&
  !rule.startsWith(`${DRIFT_RULE}/`);

/** Apply the plan's decision after native diagnostics have been collected. */
export const enforce = (
  plan: Plan,
  steps: readonly StepResult[]
): StepResult[] => {
  const policies = new Map(
    plan.paths.map(({ path, policy }) => [path, policy])
  );
  return steps.map((step) => ({
    ...step,
    findings: step.findings.map((finding) => {
      const { enforcement: _previous, ...native } = finding;
      const policy = policies.get(finding.path);
      // The most exact name wins: a shipped rule ID, then the tool's own
      // rule, then every rule of the tool.
      const setting = [
        `${ENFORCEMENT_PREFIX}${finding.rule}`,
        ...(toolOwned(finding.rule)
          ? [
              toolRuleKey(finding.source, finding.rule),
              toolRuleKey(finding.source, ANY_RULE),
            ]
          : []),
      ]
        .map((name) => policy?.find(({ key }) => key === name))
        .find((found) => found !== undefined);
      const level = EnforcementLevelSchema.safeParse(setting?.value);
      return setting !== undefined && level.success
        ? {
            ...native,
            enforcement: { level: level.data, source: setting.source },
          }
        : native;
    }),
  }));
};
