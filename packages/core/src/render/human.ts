import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { BaselineSummary } from "../contracts/baseline.ts";
import type { Finding } from "../contracts/finding.ts";
import { exitCodeOf, outcomeOf } from "../contracts/result.ts";
import type { Outcome, Result, StepResult } from "../contracts/result.ts";
import { evaluationLines } from "./evaluation.ts";

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const findingLine = (finding: Finding): string => {
  const { column, line } = finding.range.start;
  const fixable = finding.fixable ? "  (fixable)" : "";
  const { enforcement: decided } = finding;
  const recorded =
    decided?.source.kind === "file" && decided.source.file === BASELINE_FILE;
  let enforcement = decided === undefined ? "" : `  (${decided.level})`;
  if (recorded) {
    enforcement = "  (advisory, recorded)";
  }
  return `  ${line}:${column}  ${finding.severity}  ${finding.rule}  ${finding.message}  [${finding.source}]${fixable}${enforcement}`;
};

/** What the record of unfixed findings did, one line for each thing to know. */
const baselineLines = (summary: BaselineSummary | undefined): string[] => [
  ...(summary?.over ?? []).map(
    ({ found, path, recorded, rule }) =>
      `Over the record: ${path} has ${plural(found, "finding")} of ${rule} and ${BASELINE_FILE} records ${recorded}. Nothing says which is new, so all of them block.`
  ),
  ...(summary === undefined || summary.held === 0
    ? []
    : [
        `${plural(summary.held, "finding")} recorded in ${BASELINE_FILE} ${summary.held === 1 ? "does" : "do"} not block.`,
      ]),
  ...(summary === undefined || summary.fixed === 0
    ? []
    : [
        `${plural(summary.fixed, "recorded finding")} ${summary.fixed === 1 ? "is" : "are"} fixed, so ${BASELINE_FILE} can be lowered.`,
      ]),
];

/** Step-level notices. They belong to the file the step ran on. */
const noticeLines = (step: StepResult): string[] => {
  if (step.status === "incomplete") {
    return [
      `  incomplete  ${step.adapter}: ${step.reason ?? "no reason given"}`,
    ];
  }
  if (step.reason !== undefined) {
    return [`  ${step.adapter}: ${step.reason}`];
  }
  return step.status === "fixed" ? [`  fixed  ${step.adapter}`] : [];
};

/**
 * One block per path that has something to say, in the order paths first
 * appear. A finding sits under the file it names, which is not always the
 * file its step ran on.
 */
export const pathBlocks = (result: Result): string[] => {
  const byPath = new Map<string, string[]>();
  const add = (path: string, line: string) => {
    byPath.set(path, [...(byPath.get(path) ?? []), line]);
  };
  for (const entry of result.plan.paths) {
    for (const delegate of entry.delegated ?? []) {
      add(
        entry.path,
        `  delegated to ${delegate.tool}, not run by Ropes (${delegate.domains.join(", ")}; ${delegate.source.file}: ${delegate.source.key})`
      );
    }
  }
  for (const step of result.steps) {
    for (const finding of step.findings) {
      add(finding.path, findingLine(finding));
    }
    for (const notice of noticeLines(step)) {
      add(step.path, notice);
    }
  }
  return [...byPath].map(([path, lines]) => [path, ...lines].join("\n"));
};

/** One block per conflict: the two steps, the rule, and the rewrite. */
const conflictBlocks = (result: Result): string[] =>
  (result.conflicts ?? []).map((conflict) =>
    [
      `Conflict in ${conflict.path}: ${conflict.rewrittenBy} rewrote what ${conflict.rule} [${conflict.reportedBy}] then reported.`,
      conflict.diff.trimEnd(),
    ].join("\n")
  );

const VERDICT: Readonly<Record<Outcome, string>> = {
  clean: "Clean.",
  findings: "Findings remain.",
  incomplete:
    "Incomplete: at least one step could not run, so this is not a pass.",
};

const summary = (result: Result): string => {
  const { paths } = result.plan;
  const ran = result.steps.length;
  if (paths.length === 0) {
    return "No files selected, so nothing ran.";
  }
  const skipped = paths.filter((path) => path.skipped !== undefined).length;
  const delegated = paths.filter(
    (path) => (path.delegated?.length ?? 0) > 0
  ).length;
  const counts = [
    `${plural(paths.length, "file")} selected`,
    `${plural(ran, "step")} ran`,
    plural(
      result.steps.reduce((sum, step) => sum + step.findings.length, 0),
      "finding"
    ),
  ];
  const count = (status: StepResult["status"]) =>
    result.steps.filter((step) => step.status === status).length;
  const advisory = result.steps
    .flatMap((step) => step.findings)
    .filter((finding) => finding.enforcement?.level === "advisory").length;
  if (advisory > 0) {
    counts.push(`${advisory} advisory`);
  }
  if (count("fixed") > 0) {
    counts.push(`${plural(count("fixed"), "step")} fixed`);
  }
  if (count("incomplete") > 0) {
    counts.push(`${plural(count("incomplete"), "step")} incomplete`);
  }
  if (delegated > 0) {
    counts.push(
      `${plural(delegated, "selected path")} delegated to external tools`
    );
  }
  if (skipped > 0) {
    counts.push(`${plural(skipped, "file")} left out by config`);
  }
  return `${counts.join(", ")}.`;
};

/**
 * Text for a person. It takes a result and nothing else, and it derives the
 * verdict from the steps the same way the exit code does.
 */
export const renderHuman = (result: Result): string => {
  const outcome = outcomeOf(result.steps);
  const advisory = result.steps.some((step) =>
    step.findings.some((finding) => finding.enforcement?.level === "advisory")
  );
  const verdict =
    outcome === "clean" && advisory
      ? "No blocking findings."
      : VERDICT[outcome];
  return [
    ...evaluationLines(result.plan.evaluation),
    ...pathBlocks(result),
    ...conflictBlocks(result),
    ...(result.notices ?? []).map((notice) => `Note: ${notice}`),
    ...baselineLines(result.baseline),
    summary(result),
    `${verdict} Exit code ${exitCodeOf(result)}.`,
  ].join("\n\n");
};
