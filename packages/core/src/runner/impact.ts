import type { Finding } from "../contracts/finding.ts";
import type { Plan } from "../contracts/plan.ts";
import type { PolicyImpact } from "../contracts/policy-impact.ts";
import type { Result } from "../contracts/result.ts";
import { hold } from "./baseline.ts";
import { enforce } from "./enforcement.ts";

const counts = (
  findings: readonly Finding[],
  baseline: string | undefined
) => ({
  advisory: findings.filter(
    (finding) => finding.enforcement?.level === "advisory"
  ).length,
  blocking: findings.filter(
    (finding) => finding.enforcement?.level !== "advisory"
  ).length,
  held: findings.filter(
    (finding) =>
      finding.enforcement?.source.kind === "file" &&
      finding.enforcement.source.file === baseline
  ).length,
});

const keyOf = (finding: Finding) =>
  JSON.stringify([finding.path, finding.source, finding.rule]);

/** Reclassifies the same diagnostics, preserving scope and engine observations. */
export const observedImpact = (
  observed: Result,
  before: string,
  after: string
): PolicyImpact => {
  const plan: Plan = {
    ...observed.plan,
    evaluation: { at: after, simulated: true },
    paths: observed.plan.paths.map((entry) => ({
      ...entry,
      policy: entry.policy.map((setting) =>
        setting.blockingAt === undefined
          ? setting
          : {
              ...setting,
              value: after < setting.blockingAt ? "advisory" : "blocking",
            }
      ),
    })),
  };
  // A baseline hold is applied after enforcement and must be reconsidered.
  // Other native enforcement survives when no policy setting replaces it.
  const native = observed.steps.map((step) => ({
    ...step,
    findings: step.findings.map((finding) => {
      if (
        finding.enforcement?.source.kind !== "file" ||
        finding.enforcement.source.file !== plan.baseline?.file
      ) {
        return finding;
      }
      const { enforcement: _held, ...rest } = finding;
      return rest;
    }),
  }));
  const next = hold(plan, enforce(plan, native));
  const old = observed.steps.flatMap((step) => step.findings);
  const updated = next.steps.flatMap((step) => step.findings);
  const oldGroups = Map.groupBy(old, keyOf);
  const updatedGroups = Map.groupBy(updated, keyOf);
  const keys = [...oldGroups.keys()].toSorted();
  return {
    after,
    before,
    groups: keys.map((key) => {
      const findings = oldGroups.get(key) ?? [];
      const [finding] = findings;
      if (finding === undefined) {
        throw new Error("An observed finding group must contain a finding.");
      }
      return {
        after: counts(updatedGroups.get(key) ?? [], plan.baseline?.file),
        before: counts(findings, plan.baseline?.file),
        path: finding.path,
        rule: `${finding.source}/${finding.rule}`,
      };
    }),
    incomplete: observed.steps
      .filter((step) => step.status === "incomplete")
      .map((step) => ({
        adapter: step.adapter,
        path: step.path,
        reason: step.reason ?? "The check did not complete.",
      })),
    schemaVersion: 1,
    selectedFiles: observed.plan.paths.length,
    selection: observed.plan.selection,
    totals: {
      after: counts(updated, plan.baseline?.file),
      before: counts(old, plan.baseline?.file),
    },
  };
};
