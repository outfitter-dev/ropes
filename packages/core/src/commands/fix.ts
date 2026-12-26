import path from "node:path";

import type { FixReport } from "../contracts/fix.ts";
import type { Plan } from "../contracts/plan.ts";
import { EXIT_CODE, exitCodeOf } from "../contracts/result.ts";
import { changeAt, unifiedDiff } from "../render/diff.ts";
import { renderFix, renderFixJson } from "../render/fix.ts";
import {
  omittedProjectNotices,
  selectionNotices,
} from "../render/selection.ts";
import { runPlan, writesIn } from "../runner/run.ts";
import type {
  Command,
  CommandRequest,
  CommandResponse,
  FixRequest,
  Operation,
} from "./command.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps, Prepared, PrepareResult } from "./prepare.ts";
import { collectPreviewInputs, previewPaths } from "./preview-inputs.ts";
import { previewProjects } from "./project-inputs.ts";
import { CopyError, withCopy } from "./scratch.ts";
import { setupLinkProblem } from "./setup-links.ts";
import { prepareSetup } from "./setup.ts";
import { toolIgnores } from "./tool-ignores.ts";
import type { AskTools } from "./tool-ignores.ts";

/** `fix` writes the repository's files, and `doctor` the Ropes setup. */
export type WriteMode = "doctor" | "fix" | "init";

/** The text of each file a step may write. Null when it cannot be read. */
const snapshot = (
  root: string,
  plan: Plan,
  mode: WriteMode
): Promise<(string | null)[]> =>
  Promise.all(
    plan.paths.map(async (entry) => {
      if (!entry.steps.some((step) => writesIn(mode, step))) {
        return null;
      }
      try {
        return await Bun.file(path.join(root, entry.path)).text();
      } catch {
        return null;
      }
    })
  );

/**
 * Runs the plan with writes allowed under `root`, then compares each file
 * with what it held before. The comparison does not depend on what a step
 * reported, so a run that stopped partway still names what it wrote.
 */
const apply = async (
  { adapters, plan }: Prepared,
  root: string,
  run: WriteOptions
): Promise<FixRun> => {
  const before = await snapshot(root, plan, run.mode);
  const execute = () =>
    runPlan({ ...plan, root }, adapters, {
      changeAt,
      mode: run.mode,
      ...(run.dryRun ? { sourceRoot: plan.root } : {}),
    });
  let ran = await execute();
  let after = await snapshot(root, plan, run.mode);
  const reproject = await run.afterSetup?.inspect(
    run.dryRun ? root : undefined,
    before.some((value, i) => value !== after[i])
  );
  if (reproject === true) {
    const problem = await setupLinkProblem({ ...plan, root });
    if (problem !== null) {
      return { error: problem, ok: false };
    }
    ran = await execute();
    after = await snapshot(root, plan, run.mode);
  }
  const diffs = plan.paths.map((entry, index) =>
    unifiedDiff(entry.path, before[index] ?? "", after[index] ?? "")
  );
  const notices = [
    ...(ran.notices ?? []),
    ...selectionNotices(plan.selection),
    ...omittedProjectNotices(plan.selection),
  ];
  return {
    ok: true,
    value: {
      changed: plan.paths
        .filter((_, index) => before[index] !== after[index])
        .map((entry) => entry.path),
      diff: diffs.join(""),
      dryRun: run.dryRun,
      result:
        notices.length === 0 ? { ...ran, plan } : { ...ran, notices, plan },
      schemaVersion: plan.schemaVersion,
    },
  };
};

const respond = (
  request: CommandRequest,
  report: FixReport
): CommandResponse => ({
  exitCode: exitCodeOf(report.result),
  output: request.json ? renderFixJson(report) : renderFix(report),
});

export type FixRun = Operation<FixReport>;

export interface WriteOptions {
  readonly dryRun: boolean;
  readonly mode: WriteMode;
  /** Files a dry run's copy must hold even when git ignores them. */
  readonly also?: readonly string[];
  /** Run upkeep on the repaired setup before measuring its final diff. */
  readonly afterSetup?: {
    readonly prepare: () => Promise<PrepareResult>;
    /** True if the inspection changed an input to the setup plan. */
    readonly inspect: (
      copy: string | undefined,
      changed: boolean
    ) => Promise<boolean>;
  };
}

/**
 * Applies what the plan allows in this mode and returns the report. A dry
 * run does the same work on a temporary copy, so what it shows is what a
 * real run would write.
 */
export const writePlan = async (
  prepared: Prepared,
  options: WriteOptions
): Promise<FixRun> => {
  const { plan, root } = prepared;
  const { also = [], dryRun } = options;
  const linked = await setupLinkProblem(plan);
  if (linked !== null) {
    return { error: linked, ok: false };
  }
  if (!dryRun) {
    return await apply(prepared, root.root, options);
  }
  try {
    const checks = await options.afterSetup?.prepare();
    if (checks?.ok === false) {
      return checks;
    }
    const projects =
      checks === undefined ? undefined : await previewProjects(checks.value);
    const inputs = await collectPreviewInputs(checks?.value ?? prepared);
    const uniqueInputs = [
      ...new Map(inputs.map((input) => [input.path, input])).values(),
    ];
    return await withCopy<FixRun>(
      root,
      [...previewPaths(prepared, also), ...(projects?.files ?? [])],
      (copy) => apply(prepared, copy, options),
      uniqueInputs,
      projects?.active === true ||
        plan.batches.some((batch) => batch.project !== undefined)
    );
  } catch (error) {
    if (error instanceof CopyError) {
      return { error: error.message, ok: false };
    }
    throw error;
  }
};

/** Plans the request's paths, then writes what the mode allows. */
export const runWrite = async (
  request: FixRequest,
  deps: CommandDeps,
  options: Omit<WriteOptions, "dryRun">,
  askTools?: AskTools
): Promise<FixRun> => {
  const prepared = await prepare(request, deps, false, undefined, askTools);
  return prepared.ok
    ? await writePlan(prepared.value, {
        ...options,
        dryRun: request.dryRun === true,
      })
    : prepared;
};

const STOPPED =
  "Nothing was fixed: the Ropes setup needs repair first. Run `rope doctor --fix`, then run this again.";

/**
 * The setup is checked before anything is written. A config Ropes keeps
 * that is missing or behind would have an engine fix files by the wrong
 * rules, so `fix` stops and leaves the repair to `doctor --fix`.
 */
const brokenSetup = async (
  request: FixRequest,
  deps: CommandDeps
): Promise<FixRun | null> => {
  const setup = await prepareSetup(request.cwd, deps);
  if (!setup.ok) {
    return setup;
  }
  const { adapters, plan } = setup.value;
  const result = await runPlan(plan, adapters, { mode: "check" });
  if (result.outcome === "clean") {
    return null;
  }
  return {
    ok: true,
    value: {
      changed: [],
      diff: "",
      dryRun: request.dryRun === true,
      result,
      schemaVersion: plan.schemaVersion,
      stopped: STOPPED,
    },
  };
};

/**
 * Fix the repository's own files. This never writes a file
 * Ropes keeps: that is `rope doctor --fix`.
 */
export const runFix = async (
  request: FixRequest,
  deps: CommandDeps
): Promise<FixRun> =>
  request.at === undefined
    ? ((await brokenSetup(request, deps)) ??
      (await runWrite(request, deps, { mode: "fix" }, toolIgnores)))
    : {
        error: "An explicit evaluation time is only for explain and check.",
        ok: false,
      };

export const fix =
  (deps: CommandDeps): Command =>
  async (request) => {
    const ran = await runFix(request, deps);
    return ran.ok
      ? respond(request, ran.value)
      : { error: `rope: ${ran.error}`, exitCode: EXIT_CODE.incomplete };
  };
