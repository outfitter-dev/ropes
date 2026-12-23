import type { Adapter } from "../adapters/adapter.ts";
import type { PlanStep } from "../contracts/plan.ts";
import { toStep } from "../policy/batches.ts";
import { probeAdapter, versionProblem } from "../runner/ready.ts";
import type { Prepared } from "./prepare.ts";

export interface Asked {
  readonly adapter: Adapter;
  readonly on: boolean;
  readonly mine: ReadonlySet<string>;
}

/** How a comparison row names its check, and its project when it has one. */
export const rowOf = ({
  id,
  project,
}: Adapter["descriptor"]): { adapter: string; project?: string } => ({
  adapter: id,
  ...(project === undefined ? {} : { project: project.file }),
});

/**
 * Whether a planned step is this check's own: the same adapter and, where
 * the check reads one compiler project, the same project.
 */
export const ownStep =
  ({ descriptor }: Adapter) =>
  (step: PlanStep): boolean =>
    step.adapter === descriptor.id &&
    step.project === descriptor.project?.file &&
    step.setup !== true;

/**
 * Why `check` would not run the tool as installed, by the probe and the
 * version range the runner uses. A list from such a tool says nothing about
 * the tool the plan asks for, so it is not compared. A check that is on and
 * handed no file has no planned step, and is held to its registered range.
 */
export const unfit = async (
  { adapter, on }: Asked,
  { plan }: Prepared,
  strict: boolean
): Promise<string | undefined> => {
  const planned = plan.paths
    .flatMap((entry) => entry.steps)
    .find(ownStep(adapter));
  if (planned === undefined && !on) {
    return undefined;
  }
  const { tolerates, tool, versionRange } =
    planned ?? toStep(adapter.descriptor);
  const found = await probeAdapter(adapter, process.platform, plan.root);
  return (
    found.problem ??
    versionProblem(
      tool,
      found.version,
      versionRange,
      planned === undefined && strict ? undefined : tolerates
    )
  );
};
