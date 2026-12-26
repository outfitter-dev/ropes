import type { PolicyImpact } from "../contracts/policy-impact.ts";
import { observedImpact } from "../runner/impact.ts";
import { runPlan } from "../runner/run.ts";
import type { Operation, ReadRequest } from "./command.ts";
import { evaluationAt } from "./evaluation.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps } from "./prepare.ts";
import { omittedProjectProblem } from "./project-inputs.ts";
import { toolIgnores } from "./tool-ignores.ts";

export interface PolicyImpactRequest extends ReadRequest {
  readonly before: string;
  readonly after: string;
}

/** Observe once, then assess only the effect of scheduled enforcement. */
export const runPolicyImpact = async (
  request: PolicyImpactRequest,
  deps: CommandDeps
): Promise<Operation<PolicyImpact>> => {
  const before = evaluationAt(request.before);
  const after = evaluationAt(request.after);
  if (!before.ok) {
    return before;
  }
  if (!after.ok) {
    return after;
  }
  if (before.value.at >= after.value.at || request.at !== undefined) {
    return {
      error:
        "Policy impact requires increasing before and after UTC instants, without --at.",
      ok: false,
    };
  }
  const prepared = await prepare(
    { ...request, at: before.value.at },
    deps,
    false,
    undefined,
    toolIgnores
  );
  if (!prepared.ok) {
    return prepared;
  }
  const partial = omittedProjectProblem(prepared.value.plan);
  if (partial !== undefined) {
    return { error: partial, ok: false };
  }
  const observed = await runPlan(prepared.value.plan, prepared.value.adapters, {
    mode: "check",
  });
  return {
    ok: true,
    value: observedImpact(observed, before.value.at, after.value.at),
  };
};
