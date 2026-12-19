import { availableParallelism } from "node:os";

import type { Adapter, FileOutcome } from "../adapters/adapter.ts";
import type { ChangeAt, Conflict } from "../contracts/conflict.ts";
import type { Plan, PlanBatch } from "../contracts/plan.ts";
import { outcomeOf } from "../contracts/result.ts";
import type { Result, StepResult } from "../contracts/result.ts";
import { engineKey, stepLabel } from "../contracts/step-key.ts";
import { answered, incomplete } from "./answers.ts";
import { hold } from "./baseline.ts";
import { runConcurrent } from "./concurrent.ts";
import { conflictsAfter, textsOf } from "./conflicts.ts";
import type { Settled } from "./conflicts.ts";
import { enforce } from "./enforcement.ts";
import { compareFacts } from "./facts.ts";
import { noticesFor } from "./notices.ts";
import { probeAdapter, threw, versionProblem } from "./ready.ts";
import type { Readiness } from "./ready.ts";

/**
 * `fix` writes the repository's own files and `doctor` writes the Ropes
 * setup. Each only checks what the other writes. `init` writes what
 * `doctor` does, and is the one run in which an adapter may migrate.
 */
export type RunMode = "check" | "doctor" | "fix" | "init";

/** Whether a batch may write in this mode. */
export const writesIn = (
  mode: RunMode,
  step: { readonly setup?: boolean | undefined; readonly writes: boolean }
): boolean =>
  step.writes &&
  (step.setup === true ? mode === "doctor" || mode === "init" : mode === "fix");

export interface RunOptions {
  readonly mode: RunMode;
  /** Original checkout whose write constraints also apply in a preview. */
  readonly sourceRoot?: string;
  /** Defaults to the platform this process runs on. */
  readonly platform?: string;
  /**
   * How to show one step's change to a file. A `fix` run that is given it
   * looks for steps that undo each other.
   */
  readonly changeAt?: ChangeAt;
}

/**
 * Probes each engine at most once per run, however many steps use it. A
 * project engine is its own engine: two projects under one adapter id are
 * probed apart, so one project's tool cannot stand in for another's.
 */
const readiness = (
  adapters: readonly Adapter[],
  platform: string,
  root: string
) => {
  const byEngine = new Map(
    adapters.map((adapter) => [
      engineKey({
        adapter: adapter.descriptor.id,
        project: adapter.descriptor.project?.file,
      }),
      adapter,
    ])
  );
  const byId = new Map<string, Adapter>();
  for (const adapter of adapters) {
    if (!byId.has(adapter.descriptor.id)) {
      byId.set(adapter.descriptor.id, adapter);
    }
  }
  const probes = new Map<string, Promise<Readiness>>();
  // A project engine answers only for its own project. A step with no
  // project, such as a fact reporter, uses the first adapter with that id.
  return (id: string, project?: string) => {
    const adapter =
      project === undefined
        ? (byEngine.get(engineKey({ adapter: id })) ?? byId.get(id))
        : byEngine.get(engineKey({ adapter: id, project }));
    if (!adapter) {
      return { adapter, probe: undefined };
    }
    const key = engineKey({
      adapter: adapter.descriptor.id,
      project: adapter.descriptor.project?.file,
    });
    let probe = probes.get(key);
    if (probe === undefined) {
      probe = probeAdapter(adapter, platform, root);
      probes.set(key, probe);
    }
    return { adapter, probe };
  };
};

const runBatch = async (
  ready: ReturnType<typeof readiness>,
  batch: PlanBatch,
  root: string,
  { mode, sourceRoot }: RunOptions,
  partialScope: boolean
): Promise<FileOutcome[]> => {
  const all = (reason: string) =>
    batch.paths.map((path) => ({ ...incomplete(reason), path }));
  if (batch.incomplete !== undefined) {
    return all(batch.incomplete);
  }
  const { adapter, probe } = ready(batch.adapter, batch.project);
  if (!adapter) {
    return all(`no adapter registered for "${stepLabel(batch)}"`);
  }
  const found = await probe;
  const reason =
    found?.problem ??
    versionProblem(
      batch.tool,
      found?.version,
      batch.versionRange,
      batch.tolerates
    );
  if (reason !== undefined) {
    return all(reason);
  }
  const input = {
    ...(mode === "init" ? { migrate: true } : {}),
    package: batch.package,
    ...(partialScope ? { partialScope: true } : {}),
    paths: batch.paths,
    root,
    ...(sourceRoot === undefined || !writesIn(mode, batch)
      ? {}
      : { sourceRoot }),
    ...(batch.rules === undefined ? {} : { rules: batch.rules }),
    ...(batch.target === undefined ? {} : { target: batch.target }),
  };
  try {
    return answered(
      batch,
      writesIn(mode, batch)
        ? await adapter.fix(input)
        : await adapter.check(input)
    );
  } catch (error) {
    return all(threw(batch.tool, error));
  }
};

const recordOutcomes = (
  byPath: Map<string, StepResult[]>,
  { adapter, project }: PlanBatch,
  outcomes: readonly FileOutcome[]
): void => {
  for (const outcome of outcomes) {
    const step = {
      adapter,
      ...(project === undefined ? {} : { project }),
      ...outcome,
    };
    const before = byPath.get(outcome.path);
    if (before === undefined) {
      byPath.set(outcome.path, [step]);
    } else {
      before.push(step);
    }
  }
};

const runCheckBatches = async (
  plan: Plan,
  ready: ReturnType<typeof readiness>,
  options: RunOptions,
  partialScope: boolean
): Promise<FileOutcome[][]> => {
  // Starts every engine's probe before any batch waits on one.
  for (const batch of plan.batches) {
    if (batch.incomplete === undefined) {
      ready(batch.adapter, batch.project);
    }
  }
  for (const reporter of plan.facts?.reporters ?? []) {
    if (reporter.reports.length > 0) {
      ready(reporter.adapter);
    }
  }
  return await runConcurrent(plan.batches, availableParallelism(), (batch) =>
    runBatch(ready, batch, plan.root, options, partialScope)
  );
};

/**
 * Runs a plan through adapters, one start of an engine for each batch. It
 * never branches on which adapter it holds. A step that could not run marks
 * every file of its batch incomplete, never passed. When the plan names
 * shared facts, it then compares what the tools resolve for them.
 */
export const runPlan = async (
  plan: Plan,
  adapters: readonly Adapter[],
  options: RunOptions
): Promise<Result> => {
  const ready = readiness(
    adapters,
    options.platform ?? process.platform,
    plan.root
  );
  const byPath = new Map<string, StepResult[]>();
  const { changeAt, mode } = options;
  const partialScope = plan.selection.kind !== "workspace";
  const settled: Settled[] = [];
  const conflicts: Conflict[] = [];
  const undone: StepResult[] = [];
  if (mode === "check") {
    // Check batches never write; probe every needed adapter eagerly and run
    // batches concurrently while preserving deterministic plan order.
    const batchOutcomes = await runCheckBatches(
      plan,
      ready,
      options,
      partialScope
    );
    for (const [index, batch] of plan.batches.entries()) {
      recordOutcomes(byPath, batch, batchOutcomes[index] ?? []);
    }
  } else {
    for (const batch of plan.batches) {
      const watched =
        mode === "fix" && changeAt !== undefined && writesIn(mode, batch);
      // Batches run in plan order: a later step reads what an earlier one
      // wrote, and a kept config is written before the step that reads it.
      const held = watched ? await textsOf(plan.root, batch.paths) : undefined;
      const outcomes = await runBatch(
        ready,
        batch,
        plan.root,
        options,
        partialScope
      );
      if (held !== undefined && changeAt !== undefined) {
        const found = await conflictsAfter(settled, {
          adapterOf: (id) => ready(id).adapter,
          after: await textsOf(plan.root, batch.paths),
          batch,
          before: held,
          changeAt,
          root: plan.root,
        });
        conflicts.push(...found.conflicts);
        undone.push(...found.steps);
        settled.push({ batch, outcomes });
      }
      recordOutcomes(byPath, batch, outcomes);
    }
  }
  // Reported file by file, in the order the plan lists them.
  const ran = plan.paths.flatMap((planned) => byPath.get(planned.path) ?? []);
  // Compared last, so a config a step of this run wrote is the one read.
  const settings = await compareFacts(plan, ready);
  const { steps, summary } = hold(
    plan,
    enforce(plan, [...ran, ...undone, ...settings.steps])
  );
  const notices = [
    ...(await noticesFor(plan, (id) => ready(id).probe)),
    ...settings.notices,
  ];
  return {
    ...(summary === undefined ? {} : { baseline: summary }),
    ...(conflicts.length === 0 ? {} : { conflicts }),
    ...(notices.length === 0 ? {} : { notices }),
    outcome: outcomeOf(steps),
    plan,
    schemaVersion: plan.schemaVersion,
    steps,
  };
};
