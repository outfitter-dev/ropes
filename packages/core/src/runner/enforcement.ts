import {
  ANY_RULE,
  ENFORCEMENT_PREFIX,
  EnforcementLevelSchema,
  toolOwned,
  toolRuleKey,
} from "../contracts/enforcement.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";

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
      const { enforcement: previous, ...native } = finding;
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
      if (setting !== undefined && level.success) {
        return {
          ...native,
          enforcement: { level: level.data, source: setting.source },
        };
      }
      return previous === undefined
        ? native
        : { ...native, enforcement: previous };
    }),
  }));
};
