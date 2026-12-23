import type { InspectReport, RunListEntry } from "../contracts/inspect.ts";
import { stepLabel } from "../contracts/step-key.ts";
import { encodePlan } from "../contracts/wire.ts";
import { renderPlan } from "./plan.ts";

const formatFilters = (report: InspectReport): string => {
  const parts: string[] = [];
  if (report.filter.file !== undefined) {
    parts.push(`file=${report.filter.file}`);
  }
  if (report.filter.rule !== undefined) {
    parts.push(`rule=${report.filter.rule}`);
  }
  if (report.filter.adapter !== undefined) {
    parts.push(`adapter=${report.filter.adapter}`);
  }
  if (report.filter.planOnly === true) {
    parts.push("plan");
  }
  return parts.length === 0 ? "all" : parts.join(", ");
};

/** Renders a sliced `rope inspect` report for human readers. */
export const renderInspect = (report: InspectReport): string => {
  const lines = [
    `Run ${report.runId} (${report.outcome}, recorded ${report.recordedAt})`,
    `Filter: ${formatFilters(report)}`,
  ];
  if (report.plan !== undefined) {
    lines.push("", renderPlan(report.plan, { configFile: null, tools: [] }));
    return lines.join("\n");
  }
  const active = report.steps.filter((step) => step.status !== "passed");
  if (active.length === 0) {
    lines.push(
      `Matched ${report.counts.steps} step(s) across ${report.counts.paths} path(s), 0 findings.`
    );
    return lines.join("\n");
  }
  for (const step of active) {
    if (step.status === "incomplete") {
      lines.push(
        `  incomplete  ${step.path}  [${stepLabel(step)}]  ${step.reason ?? "no reason given"}`
      );
      continue;
    }
    for (const finding of step.findings) {
      const level =
        finding.enforcement?.level === "advisory"
          ? "advisory"
          : finding.severity;
      lines.push(
        `  ${step.path}:${finding.range.start.line}:${finding.range.start.column}  ${level}  ${finding.rule}  ${finding.message}  [${stepLabel({ adapter: finding.source, project: step.project })}]`
      );
    }
  }
  lines.push(
    "",
    `Matched ${report.counts.steps} step(s), ${report.counts.findings} finding(s), ${report.counts.incomplete} incomplete.`
  );
  return lines.join("\n");
};

/** Renders a sliced `rope inspect` report as JSON (with normalized wire plan when `--plan` is set). */
export const renderInspectJson = (report: InspectReport): string => {
  const payload =
    report.plan === undefined
      ? report
      : { ...report, plan: encodePlan(report.plan) };
  return JSON.stringify(payload, null, 2);
};

/** Renders the saved run list for the current worktree. */
export const renderRunList = (runs: readonly RunListEntry[]): string => {
  if (runs.length === 0) {
    return "No saved runs for this worktree.";
  }
  return runs
    .map(
      (entry) =>
        `${entry.runId}  ${entry.outcome.padEnd(10)}  ${entry.recordedAt}  ${entry.selectedPaths} files, ${entry.findings} findings, ${entry.incomplete} incomplete`
    )
    .join("\n");
};
