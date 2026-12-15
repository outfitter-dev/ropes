import type { ToolStatus } from "../contracts/doctor.ts";
import type { RepairPathProbe, RepairRecord } from "../contracts/repair.ts";
import type { StepResult } from "../contracts/result.ts";

interface UnknownStepEvidence {
  readonly adapter: null;
  readonly findings: readonly [];
  readonly observed: false;
  readonly path: null;
  readonly reason: null;
  readonly status: "unknown";
}

interface ObservedStepEvidence {
  readonly adapter: string;
  readonly findings: StepResult["findings"];
  readonly observed: true;
  readonly path: string;
  readonly reason: string | null;
  readonly status: StepResult["status"];
}

export type RepairStepEvidence = UnknownStepEvidence | ObservedStepEvidence;

export interface RepairStepDiagnosis {
  readonly adapter: string;
  readonly change: "added" | "matched" | "removed" | "unmatched";
  readonly current: RepairStepEvidence;
  readonly original: RepairStepEvidence;
  readonly path: string;
}

interface UnknownPathProbe {
  readonly observed: false;
}

interface ObservedPathProbe extends RepairPathProbe {
  readonly observed: true;
}

export interface RepairToolDiagnosis {
  /** Outcome of the adapter probe made by the repair hook child. */
  readonly outcome: "problem" | "ready";
  readonly status: ToolStatus;
  readonly tool: string;
}

export interface RepairDiagnosis {
  readonly capturedAt: string;
  /** One named child PATH lookup, not the adapter's invocation. */
  readonly childPathProbe: ObservedPathProbe | UnknownPathProbe;
  readonly id: string;
  readonly outcome: RepairRecord["result"]["outcome"];
  /** The hook does not establish what the parent agent could resolve. */
  readonly parent: { readonly availability: "unknown" };
  readonly steps: readonly RepairStepDiagnosis[];
  readonly tools: readonly RepairToolDiagnosis[];
}

const UNKNOWN_STEP: UnknownStepEvidence = {
  adapter: null,
  findings: [],
  observed: false,
  path: null,
  reason: null,
  status: "unknown",
};

const evidenceOf = (step: StepResult | undefined): RepairStepEvidence =>
  step === undefined
    ? UNKNOWN_STEP
    : {
        adapter: step.adapter,
        findings: step.findings,
        observed: true,
        path: step.path,
        reason: step.reason ?? null,
        status: step.status,
      };

const stepKey = ({ adapter, path }: StepResult): string =>
  `${adapter}\n${path}`;

const groupedSteps = (
  steps: readonly StepResult[]
): Map<string, StepResult[]> => {
  const grouped = new Map<string, StepResult[]>();
  for (const step of steps) {
    const key = stepKey(step);
    const group = grouped.get(key) ?? [];
    group.push(step);
    grouped.set(key, group);
  }
  return grouped;
};

const diagnosedStep = (
  identity: StepResult,
  change: RepairStepDiagnosis["change"],
  original?: StepResult,
  current?: StepResult
): RepairStepDiagnosis => ({
  adapter: identity.adapter,
  change,
  current: evidenceOf(current),
  original: evidenceOf(original),
  path: identity.path,
});

const diagnoseSteps = (record: RepairRecord): RepairStepDiagnosis[] => {
  const original = groupedSteps(record.original.steps);
  const current = groupedSteps(record.result.steps);
  const keys = [
    ...original.keys(),
    ...[...current.keys()].filter((key) => !original.has(key)),
  ];
  return keys.flatMap((key) => {
    const before = original.get(key) ?? [];
    const after = current.get(key) ?? [];
    const [oneBefore] = before;
    const [oneAfter] = after;
    if (
      before.length === 1 &&
      after.length === 1 &&
      oneBefore !== undefined &&
      oneAfter !== undefined
    ) {
      return [diagnosedStep(oneBefore, "matched", oneBefore, oneAfter)];
    }
    if (before.length === 1 && after.length === 0 && oneBefore !== undefined) {
      return [diagnosedStep(oneBefore, "removed", oneBefore)];
    }
    if (before.length === 0 && after.length === 1 && oneAfter !== undefined) {
      return [diagnosedStep(oneAfter, "added", undefined, oneAfter)];
    }
    return [
      ...before.map((step) =>
        diagnosedStep(step, "unmatched", step, undefined)
      ),
      ...after.map((step) => diagnosedStep(step, "unmatched", undefined, step)),
    ];
  });
};

const diagnoseTools = (record: RepairRecord): RepairToolDiagnosis[] =>
  record.tools.map((status) => ({
    outcome: status.problem === undefined ? "ready" : "problem",
    status,
    tool: status.tool,
  }));

/** Project retained repair records into an offline, explicitly observed diagnosis. */
export const diagnoseRepairs = (
  records: readonly RepairRecord[]
): readonly RepairDiagnosis[] =>
  records.map((record) => ({
    capturedAt: record.capturedAt,
    childPathProbe:
      record.childPathProbe === undefined
        ? { observed: false }
        : { ...record.childPathProbe, observed: true },
    id: record.id,
    outcome: record.result.outcome,
    parent: { availability: "unknown" },
    steps: diagnoseSteps(record),
    tools: diagnoseTools(record),
  }));
