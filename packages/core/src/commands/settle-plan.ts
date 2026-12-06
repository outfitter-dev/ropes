import type { Plan } from "../contracts/plan.ts";
import type { PackageTarget } from "../contracts/targets.ts";
import { readTargets, targetRequestsOf } from "./targets.ts";
import type { ToolIgnores } from "./tool-ignores.ts";

/**
 * The plan once what only the repository can say is read. A verb that
 * starts the tools asks each one which planned files its own ignore
 * settings pass over, and no step of that tool is planned for them. Then
 * the package manifests the remaining steps' support conditions name are
 * read. Each answer is an input to the same pure resolver.
 */
export const settlePlan = async (
  resolve: (targets?: readonly PackageTarget[], ignored?: ToolIgnores) => Plan,
  ask: (first: Plan) => Promise<ToolIgnores | undefined> | undefined,
  root: string
): Promise<Plan> => {
  const first = resolve();
  const ignored = await ask(first);
  const plan = ignored === undefined ? first : resolve([], ignored);
  const requests = targetRequestsOf(plan);
  return requests.length === 0
    ? plan
    : resolve(await readTargets(root, requests), ignored);
};
