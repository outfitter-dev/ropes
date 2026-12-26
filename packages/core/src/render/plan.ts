import type { ToolStatus } from "../contracts/doctor.ts";
import type {
  MaxLinesPolicy,
  Plan,
  PlanBatch,
  PlannedPath,
  PlanStep,
  PolicyValue,
  Provenance,
} from "../contracts/plan.ts";
import { stepLabel } from "../contracts/step-key.ts";
import type { TargetDecision } from "../contracts/targets.ts";
import { evaluationLines } from "./evaluation.ts";
import { factsBlock } from "./facts.ts";
import { groupHeading, groupPlannedPaths } from "./plan-groups.ts";
import { localRulesBlock, rulesBlock } from "./rules.ts";
import { omittedProjectNotices, selectionLines } from "./selection.ts";

export type { ToolStatus } from "../contracts/doctor.ts";

export interface PlanRenderOptions {
  /** Print every file individually instead of grouping identical profiles on workspace runs. */
  readonly verbose?: boolean;
}

/** What `explain` knows beyond the plan itself. */
export interface PlanContext {
  /** Root-relative config file. Null when the defaults apply. */
  readonly configFile: string | null;
  readonly tools: readonly ToolStatus[];
}

const origin = (source: Provenance): string =>
  source.kind === "default" ? "default" : `${source.file}: ${source.key}`;

const policyLine = (setting: PolicyValue): string => {
  const deadline =
    setting.blockingAt === undefined
      ? ""
      : `, blocking from ${setting.blockingAt}`;
  return `    ${setting.key} = ${String(setting.value)}  (${origin(setting.source)}${deadline})`;
};

const targetLine = (target: TargetDecision): string => {
  const source = target.fact?.source;
  const evidence =
    source === undefined
      ? "no target evidence"
      : `${source.file} ${source.key}`;
  return `  ${target.adapter} ${target.decision} — ${target.reason} (${evidence})`;
};

/** How many other files the step's one start of the engine also covers. */
const company = (
  step: PlanStep,
  planned: PlannedPath,
  batches: readonly PlanBatch[]
): string => {
  const batch = batches.find(
    (candidate) =>
      candidate.adapter === step.adapter &&
      (candidate.unit === "workspace" ||
        candidate.package === planned.package) &&
      candidate.paths.includes(planned.path)
  );
  if (batch?.unit !== undefined) {
    return `  (${batch.unit} step)`;
  }
  const others = (batch?.paths.length ?? 1) - 1;
  if (others === 0) {
    return "";
  }
  return `  with ${others} other ${others === 1 ? "file" : "files"}`;
};

/** What the verbs do with a step. Setup is written by `doctor --fix` only. */
const doing = (step: PlanStep): string => {
  if (!step.writes) {
    return "checks";
  }
  return step.setup === true
    ? "checks, and `doctor --fix` writes"
    : "checks and fixes";
};

const stepLine =
  (planned: PlannedPath, batches: readonly PlanBatch[]) =>
  (step: PlanStep): string =>
    [
      `    ${stepLabel(step)}  ${step.tool} ${step.versionRange}  ${doing(step)}${company(step, planned, batches)}`,
      ...(step.recovery === undefined
        ? []
        : [
            `      recovery  ${step.recovery.tool} ${step.recovery.version} (${step.recovery.package}) on ${step.recovery.platform} when ${step.recovery.when}`,
          ]),
    ].join("\n");

const LAYER = {
  generated: "generated from the Ropes config, and extends the preset",
  preset: "the preset this Ropes ships",
  root: "the config the tool reads first, which extends the generated one",
} satisfies Record<NonNullable<PlannedPath["layer"]>, string>;

const REASON = {
  excluded: "excluded",
  generated: "generated",
  "not-included": "not included",
} satisfies Record<NonNullable<PlannedPath["skipped"]>["reason"], string>;

const pathBlock =
  (batches: readonly PlanBatch[]) =>
  (planned: PlannedPath, heading = planned.path): string => {
    if (planned.skipped) {
      const { reason, source } = planned.skipped;
      return `${heading}\n  left out: ${REASON[reason]} (${origin(source)})`;
    }
    return [
      heading,
      ...(planned.layer === undefined
        ? []
        : [`  layer: ${planned.layer}, ${LAYER[planned.layer]}`]),
      `  package: ${planned.package === "." ? "the workspace" : planned.package}`,
      ...(planned.delegated ?? []).map(
        ({ tool, domains, source }) =>
          `  delegated to ${tool}, not run by Ropes (${domains.join(", ")}; ${origin(source)})`
      ),
      ...(planned.protected ?? []).map(
        ({ tool, source }) =>
          `  authored config protected for ${tool} (${origin(source)})`
      ),
      ...(planned.ignored ?? []).map(
        ({ adapter, tool }) =>
          `  ${adapter} not run: ${tool} leaves this file out by its own ignore settings or config`
      ),
      "  policy",
      ...planned.policy.map(policyLine),
      ...Object.entries(planned.baseline ?? {}).map(
        ([rule, count]) =>
          `  recorded: up to ${count} of ${rule} ${count === 1 ? "does" : "do"} not block`
      ),
      ...(planned.targets ?? []).map(targetLine),
      ...(planned.steps.length === 0
        ? ["  no step applies to this file"]
        : ["  steps", ...planned.steps.map(stepLine(planned, batches))]),
    ].join("\n");
  };

const scopedSteps = (batches: readonly PlanBatch[]): string[] =>
  batches.flatMap((batch) => {
    if (batch.unit === undefined) {
      return [];
    }
    const scope =
      batch.unit === "workspace" ? "Workspace" : `Package ${batch.package}`;
    return [
      [
        `${scope} step for ${batch.adapter}${batch.project === undefined ? "" : ` (${batch.project})`} covers`,
        ...batch.paths.map((path) => `  ${path}`),
      ].join("\n"),
    ];
  });

export const toolLine = (status: ToolStatus): string => {
  if (status.problem !== undefined) {
    // A tool that was not found states no version, so the line says which
    // one to install.
    const needs =
      status.version === undefined ? ` (needs ${status.versionRange})` : "";
    return `  ${status.tool}  unavailable: ${status.problem}${needs}`;
  }
  const name = [status.tool, status.version].filter(Boolean).join(" ");
  const line = `  ${name}  available, needs ${status.versionRange}`;
  return status.notice === undefined ? line : `${line}\n    ${status.notice}`;
};

const summary = (plan: Plan): string => {
  const steps = plan.paths.reduce((sum, entry) => sum + entry.steps.length, 0);
  const files = plan.paths.length;
  const starts = plan.batches.length;
  return files === 0
    ? "No files selected, so there is nothing to plan."
    : `${files} ${files === 1 ? "file" : "files"}, ${steps} ${steps === 1 ? "step" : "steps"} planned in ${starts} ${starts === 1 ? "batch" : "batches"}. Nothing was run.`;
};

const pathBlocksFor = (
  plan: Plan,
  options: PlanRenderOptions
): { readonly blocks: string[]; readonly grouped: boolean } => {
  const renderEntry = pathBlock(plan.batches);
  const shouldGroup =
    options.verbose !== true &&
    (plan.selection.kind === "workspace" ||
      plan.selection.kind === "changes") &&
    plan.paths.length > 1;
  if (!shouldGroup) {
    return {
      blocks: plan.paths.map((entry) => renderEntry(entry)),
      grouped: false,
    };
  }
  const groups = groupPlannedPaths(plan.paths);
  const grouped = groups.some((group) => group.paths.length > 1);
  return {
    blocks: groups.map((group) =>
      renderEntry(group.representative, groupHeading(group.paths))
    ),
    grouped,
  };
};

const maxLinesBlock = (policy: MaxLinesPolicy): string => {
  const flags = [
    ...(policy.skipBlankLines ? ["skipBlankLines"] : []),
    ...(policy.skipComments ? ["skipComments"] : []),
  ];
  const opts = flags.length === 0 ? "" : ` (${flags.join(", ")})`;
  return [
    `Max lines: ${policy.max}${opts} (${origin(policy.source)})`,
    ...policy.ceilings.map(
      (entry) =>
        `  ceiling ${entry.path}: ${entry.limit} (${origin(entry.source)})`
    ),
  ].join("\n");
};

/** The plan as text for a person. `check` and `fix` run exactly these steps. */
export const renderPlan = (
  plan: Plan,
  context: PlanContext,
  options: PlanRenderOptions = {}
): string => {
  const { blocks, grouped } = pathBlocksFor(plan, options);
  return [
    [
      `Root: ${plan.root}`,
      `Config: ${context.configFile ?? "none, so the defaults apply"}`,
      ...(plan.baseline === undefined
        ? []
        : [`Recorded findings: ${plan.baseline.file}`]),
    ].join("\n"),
    ...evaluationLines(plan.evaluation),
    ...selectionLines(plan.selection),
    ...omittedProjectNotices(plan.selection).map((notice) => `Note: ${notice}`),
    ...blocks,
    ...scopedSteps(plan.batches),
    ...(plan.facts === undefined ? [] : [factsBlock(plan.facts)]),
    ...(plan.maxLines === undefined ? [] : [maxLinesBlock(plan.maxLines)]),
    ...(plan.rules === undefined ? [] : [rulesBlock(plan.rules, true, "rope")]),
    ...(plan.localRules === undefined
      ? []
      : [localRulesBlock(plan.localRules)]),
    ...(context.tools.length === 0
      ? []
      : [["Tools", ...context.tools.map(toolLine)].join("\n")]),
    ...(grouped
      ? [
          "Grouped by policy profile (run with explicit paths or --verbose for per-file details).",
        ]
      : []),
    summary(plan),
  ].join("\n\n");
};
