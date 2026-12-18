import type { PolicyImpact } from "../contracts/policy-impact.ts";
import { stepLabel } from "../contracts/step-key.ts";

export const renderPolicyImpact = (report: PolicyImpact): string =>
  [
    "Observed policy impact (simulated enforcement). One check supplies both instants.",
    `Before ${report.before}`,
    `After  ${report.after}`,
    `${report.selectedFiles} files selected (${report.selection.kind}).`,
    `Observed blockers ${report.totals.before.blocking} → ${report.totals.after.blocking}. Baseline held ${report.totals.before.held} → ${report.totals.after.held}.`,
    ...report.groups.map(
      (group) =>
        `${group.path} · ${group.rule}\n  Blocking ${group.before.blocking} → ${group.after.blocking}, advisory ${group.before.advisory} → ${group.after.advisory}, baseline held ${group.before.held} → ${group.after.held}`
    ),
    ...report.incomplete.map(
      (step) => `Incomplete ${stepLabel(step)} · ${step.path}: ${step.reason}`
    ),
    report.incomplete.length > 0
      ? "Impact incomplete. Some required checks did not run."
      : "Assessment complete. No files were changed.",
  ].join("\n");
