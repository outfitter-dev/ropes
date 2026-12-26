import type { Result } from "../contracts/result.ts";
import { EXIT_CODE, exitCodeOf } from "../contracts/result.ts";
import { renderHuman } from "../render/human.ts";
import { describeIdle } from "../render/idle.ts";
import { renderJson } from "../render/json.ts";
import {
  omittedProjectNotices,
  selectionNotices,
} from "../render/selection.ts";
import { runPlan } from "../runner/run.ts";
import { strayBaseline } from "./baseline-paths.ts";
import type { Command, Operation, ReadRequest } from "./command.ts";
import { idleOf } from "./idle.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps } from "./prepare.ts";
import { saveRunReport } from "./run-store.ts";
import { toolIgnores } from "./tool-ignores.ts";

/** Runs the plan read-only. No adapter is asked to write. */
export const runCheck = async (
  request: ReadRequest,
  deps: CommandDeps
): Promise<Operation<Result>> => {
  const prepared = await prepare(request, deps, false, undefined, toolIgnores);
  if (!prepared.ok) {
    return prepared;
  }
  const { adapters, plan } = prepared.value;
  const result = await runPlan(plan, adapters, { mode: "check" });
  // A whole-repository run says which checks are on and read nothing. The
  // notes change no outcome.
  const idle =
    plan.selection.kind === "workspace"
      ? idleOf(prepared.value).map(describeIdle)
      : [];
  const descriptorById = new Map(
    adapters.map((adapter) => [adapter.descriptor.id, adapter.descriptor])
  );
  const partialScopeNotices =
    plan.selection.kind === "paths"
      ? plan.batches.flatMap((batch) => {
          const template = descriptorById.get(
            batch.adapter
          )?.partialScopeNotice;
          if (template === undefined) {
            return [];
          }
          const count = batch.paths.length;
          const files = `${count} ${count === 1 ? "file" : "files"}`;
          return [template.replaceAll("{files}", files)];
        })
      : [];
  const stray =
    plan.baseline === undefined ? await strayBaseline(plan.root) : undefined;
  const extra = [
    ...(stray === undefined ? [] : [stray]),
    ...selectionNotices(plan.selection),
    ...omittedProjectNotices(plan.selection),
    ...partialScopeNotices,
    ...idle,
  ];
  const baseResult: Result =
    extra.length === 0
      ? result
      : { ...result, notices: [...(result.notices ?? []), ...extra] };
  const saved = await saveRunReport(baseResult);
  if (saved.ok) {
    return { ok: true, value: { ...baseResult, runId: saved.runId } };
  }
  return {
    ok: true,
    value: {
      ...baseResult,
      notices: [...(baseResult.notices ?? []), saved.notice],
    },
  };
};

export const check =
  (deps: CommandDeps): Command =>
  async (request) => {
    const ran = await runCheck(request, deps);
    if (!ran.ok) {
      return {
        error: `rope: ${ran.error}`,
        exitCode: EXIT_CODE.incomplete,
      };
    }
    const result = ran.value;
    return {
      exitCode: exitCodeOf(result),
      output: request.json ? renderJson(result) : renderHuman(result),
    };
  };
