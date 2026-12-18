import type { Plan, PlannedPath, PlanStep, PolicyValue } from "./plan.ts";
import type { Result, StepResult } from "./result.ts";
import { stepKey } from "./step-key.ts";
import type {
  PassedBatch,
  PlanProfile,
  WirePlan,
  WirePlannedPath,
  WireResult,
} from "./wire-schema.ts";

export {
  PassedBatchSchema,
  PlanProfileSchema,
  WirePlannedPathSchema,
  WirePlanSchema,
  WireResultSchema,
} from "./wire-schema.ts";
export type {
  PassedBatch,
  PlanProfile,
  WirePlan,
  WirePlannedPath,
  WireResult,
} from "./wire-schema.ts";

const intern = <T>(
  table: T[],
  indexByKey: Map<string, number>,
  value: T
): number => {
  const key = JSON.stringify(value);
  const existing = indexByKey.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const next = table.length;
  table.push(value);
  indexByKey.set(key, next);
  return next;
};

/** Encodes a resolved plan into normalized wire schema 9. */
export const encodePlan = (plan: Plan): WirePlan => {
  const policies: (readonly PolicyValue[])[] = [];
  const policyIndex = new Map<string, number>();
  const stepProfiles: (readonly PlanStep[])[] = [];
  const stepIndex = new Map<string, number>();
  const profiles: PlanProfile[] = [];
  const profileIndex = new Map<string, number>();

  const paths: WirePlannedPath[] = plan.paths.map((entry) => {
    const { package: pkg, policy, steps, ...rest } = entry;
    const pIdx = intern(policies, policyIndex, policy);
    const sIdx = intern(stepProfiles, stepIndex, steps);
    const profIdx = intern(profiles, profileIndex, {
      package: pkg,
      policy: pIdx,
      steps: sIdx,
    });
    return { ...rest, profile: profIdx };
  });

  const { paths: _ignored, ...planRest } = plan;
  return {
    ...planRest,
    paths,
    policies,
    profiles,
    stepProfiles,
  };
};

/** Decodes a normalized wire schema 9 plan back to its full domain `Plan`. */
export const decodePlan = (wire: WirePlan): Plan => {
  const paths: PlannedPath[] = wire.paths.map((entry) => {
    const { profile: profileIdx, ...rest } = entry;
    const profile = wire.profiles[profileIdx];
    if (profile === undefined) {
      throw new Error(`Invalid profile index ${profileIdx}`);
    }
    const policy = wire.policies[profile.policy];
    const steps = wire.stepProfiles[profile.steps];
    if (policy === undefined || steps === undefined) {
      throw new Error(
        `Invalid policy or step profile index in profile ${profileIdx}`
      );
    }
    return {
      ...rest,
      package: profile.package,
      policy,
      steps,
    };
  });
  const {
    paths: _paths,
    policies: _policies,
    profiles: _profiles,
    stepProfiles: _stepProfiles,
    ...rest
  } = wire;
  return { ...rest, paths };
};

const isCleanPassed = (step: StepResult): boolean =>
  step.status === "passed" &&
  step.findings.length === 0 &&
  step.reason === undefined;

/** Encodes a result into normalized wire schema 9, summarizing clean passed batch steps. */
export const encodeResult = (result: Result): WireResult => {
  const batchIndexByKey = new Map<string, number>();
  for (let index = 0; index < result.plan.batches.length; index += 1) {
    const batch = result.plan.batches[index];
    if (batch === undefined) {
      continue;
    }
    for (const file of batch.paths) {
      batchIndexByKey.set(stepKey(batch, file), index);
    }
  }
  const keyCounts = new Map<string, number>();
  for (const step of result.steps) {
    const key = stepKey(step, step.path);
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  const passedByBatch = new Map<number, string[]>();
  const remainingSteps: StepResult[] = [];
  for (const step of result.steps) {
    const key = stepKey(step, step.path);
    const batchIndex =
      isCleanPassed(step) && keyCounts.get(key) === 1
        ? batchIndexByKey.get(key)
        : undefined;
    if (batchIndex === undefined) {
      remainingSteps.push(step);
    } else {
      const list = passedByBatch.get(batchIndex);
      if (list === undefined) {
        passedByBatch.set(batchIndex, [step.path]);
      } else {
        list.push(step.path);
      }
    }
  }
  const passed: PassedBatch[] = [...passedByBatch.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([batchIndex, covered]) => {
      const batch = result.plan.batches[batchIndex];
      const coveredSet = new Set(covered);
      const allCovered =
        batch !== undefined &&
        coveredSet.size === batch.paths.length &&
        batch.paths.every((file) => coveredSet.has(file));
      return allCovered
        ? { batch: batchIndex }
        : { batch: batchIndex, paths: covered };
    });

  const { plan, steps: _steps, ...rest } = result;
  return {
    ...rest,
    ...(passed.length === 0 ? {} : { passed }),
    plan: encodePlan(plan),
    steps: remainingSteps,
  };
};

/** Decodes a normalized wire schema 9 result back to its full domain `Result`. */
export const decodeResult = (wire: WireResult): Result => {
  const plan = decodePlan(wire.plan);
  const pathOrder = new Map(
    plan.paths.map((entry, index) => [entry.path, index])
  );
  const batchOrder = new Map<string, number>();
  for (let index = 0; index < plan.batches.length; index += 1) {
    const batch = plan.batches[index];
    if (batch === undefined) {
      continue;
    }
    for (const file of batch.paths) {
      batchOrder.set(stepKey(batch, file), index);
    }
  }
  const expandedPassed: StepResult[] = (wire.passed ?? []).flatMap((entry) => {
    const batch = plan.batches[entry.batch];
    if (batch === undefined) {
      return [];
    }
    const covered = entry.paths ?? batch.paths;
    return covered.map((file): StepResult => ({
      adapter: batch.adapter,
      findings: [],
      path: file,
      ...(batch.project === undefined ? {} : { project: batch.project }),
      status: "passed",
    }));
  });
  const batchSteps: StepResult[] = [];
  const extraSteps: StepResult[] = [];
  const seenBatchKey = new Set<string>();
  for (const step of [...wire.steps, ...expandedPassed]) {
    const key = stepKey(step, step.path);
    if (
      pathOrder.has(step.path) &&
      batchOrder.has(key) &&
      !seenBatchKey.has(key)
    ) {
      seenBatchKey.add(key);
      batchSteps.push(step);
    } else {
      extraSteps.push(step);
    }
  }
  batchSteps.sort((a, b) => {
    const pa = pathOrder.get(a.path) ?? Number.MAX_SAFE_INTEGER;
    const pb = pathOrder.get(b.path) ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) {
      return pa - pb;
    }
    const ba = batchOrder.get(stepKey(a, a.path)) ?? Number.MAX_SAFE_INTEGER;
    const bb = batchOrder.get(stepKey(b, b.path)) ?? Number.MAX_SAFE_INTEGER;
    return ba - bb;
  });
  const { passed: _passed, plan: _plan, steps: _steps, ...rest } = wire;
  return {
    ...rest,
    plan,
    steps: [...batchSteps, ...extraSteps],
  };
};
