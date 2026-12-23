import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { BaselineSummary } from "../contracts/baseline.ts";
import type { Finding } from "../contracts/finding.ts";
import { exitCodeOf, outcomeOf } from "../contracts/result.ts";
import type { Outcome, Result, StepResult } from "../contracts/result.ts";
import { stepLabel } from "../contracts/step-key.ts";
import { evaluationLines } from "./evaluation.ts";
import { selectionLines, selectionNotices } from "./selection.ts";

const MAX_FINDINGS_PER_RULE = 5;
const MAX_TOTAL_FINDINGS = 25;

export interface HumanRenderOptions {
  /** Print per-path delegated details and all findings without grouping caps. */
  readonly verbose?: boolean;
}

const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

const findingLine = (finding: Finding, project?: string): string => {
  const { column, line } = finding.range.start;
  const fixable = finding.fixable ? "  (fixable)" : "";
  const { enforcement: decided } = finding;
  const recorded =
    decided?.source.kind === "file" && decided.source.file === BASELINE_FILE;
  let enforcement = decided === undefined ? "" : `  (${decided.level})`;
  if (recorded) {
    enforcement = "  (advisory, recorded)";
  }
  return `  ${line}:${column}  ${finding.severity}  ${finding.rule}  ${finding.message}  [${stepLabel({ adapter: finding.source, project })}]${fixable}${enforcement}`;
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
      `  incomplete  ${stepLabel(step)}: ${step.reason ?? "no reason given"}`,
    ];
  }
  if (step.reason !== undefined) {
    return [`  ${stepLabel(step)}: ${step.reason}`];
  }
  return step.status === "fixed" ? [`  fixed  ${stepLabel(step)}`] : [];
};

const groupedDelegatedLine = (result: Result): string[] => {
  const tools = new Set<string>();
  let paths = 0;
  for (const entry of result.plan.paths) {
    if ((entry.delegated?.length ?? 0) === 0) {
      continue;
    }
    paths += 1;
    for (const delegate of entry.delegated ?? []) {
      tools.add(delegate.tool);
    }
  }
  if (paths === 0) {
    return [];
  }
  const names = [...tools].join(", ");
  return [
    `Delegated: ${plural(paths, "path")} delegated to ${names}, not run by Ropes (use --verbose for per-path details).`,
  ];
};

/**
 * One block per path that has something to say, in the order paths first
 * appear. A finding sits under the file it names, which is not always the
 * file its step ran on.
 */
export const pathBlocks = (
  result: Result,
  options: HumanRenderOptions = {}
): string[] => {
  const verbose = options.verbose === true;
  const byPath = new Map<string, string[]>();
  const add = (path: string, line: string) => {
    byPath.set(path, [...(byPath.get(path) ?? []), line]);
  };
  if (verbose) {
    for (const entry of result.plan.paths) {
      for (const delegate of entry.delegated ?? []) {
        add(
          entry.path,
          `  delegated to ${delegate.tool}, not run by Ropes (${delegate.domains.join(", ")}; ${delegate.source.file}: ${delegate.source.key})`
        );
      }
    }
  }
  const shownByRule = new Map<string, number>();
  const omittedByRule = new Map<string, number>();
  let totalShown = 0;
  // A project engine names its project, so a finding from one project is
  // never read as the verdict of another on the same file.
  const allFindings = result.steps.flatMap(({ findings, project }) =>
    findings.map((finding) => ({ finding, project }))
  );
  const prioritized = [
    ...allFindings.filter(
      ({ finding }) => finding.enforcement?.level !== "advisory"
    ),
    ...allFindings.filter(
      ({ finding }) => finding.enforcement?.level === "advisory"
    ),
  ];
  for (const { finding, project } of prioritized) {
    const level =
      finding.enforcement?.level === "advisory" ? "advisory" : "blocking";
    // Each project gets its own quota, so one project cannot hide another's.
    const label = stepLabel({ adapter: finding.source, project });
    const key = `${label}\0${finding.rule}\0${level}`;
    const seen = shownByRule.get(key) ?? 0;
    const underCap =
      verbose ||
      (seen < MAX_FINDINGS_PER_RULE && totalShown < MAX_TOTAL_FINDINGS);
    if (underCap) {
      add(finding.path, findingLine(finding, project));
      shownByRule.set(key, seen + 1);
      totalShown += 1;
    } else {
      omittedByRule.set(key, (omittedByRule.get(key) ?? 0) + 1);
    }
  }
  for (const step of result.steps) {
    for (const notice of noticeLines(step)) {
      add(step.path, notice);
    }
  }
  const blocks = [...byPath].map(([path, lines]) =>
    [path, ...lines].join("\n")
  );
  const omittedLines = [...omittedByRule.entries()].map(([key, count]) => {
    const [source, rule, level] = key.split("\0");
    return `... ${plural(count, "more finding")} of ${rule} [${source}] (${level}) omitted (run with --verbose to show all).`;
  });
  return [...blocks, ...omittedLines];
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
export const renderHuman = (
  result: Result,
  options: HumanRenderOptions = {}
): string => {
  const outcome = outcomeOf(result.steps);
  const advisory = result.steps.some((step) =>
    step.findings.some((finding) => finding.enforcement?.level === "advisory")
  );
  const verdict =
    outcome === "clean" && advisory
      ? "No blocking findings."
      : VERDICT[outcome];
  const blocks = pathBlocks(result, options);
  const delegatedLine =
    options.verbose === true ? [] : groupedDelegatedLine(result);
  const shownSelectionNotices = new Set(
    selectionNotices(result.plan.selection)
  );
  const extraNotices = (result.notices ?? []).filter(
    (notice) => !shownSelectionNotices.has(notice)
  );
  return [
    ...evaluationLines(result.plan.evaluation),
    ...selectionLines(result.plan.selection),
    ...blocks,
    ...delegatedLine,
    ...conflictBlocks(result),
    ...extraNotices.map((notice) => `Note: ${notice}`),
    ...baselineLines(result.baseline),
    summary(result),
    `${verdict} Exit code ${exitCodeOf(result)}.`,
  ].join("\n\n");
};
