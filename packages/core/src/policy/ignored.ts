import type { Ignored, PlanStep } from "../contracts/plan.ts";

/**
 * Sets apart the steps whose own tool leaves the file out. The fallback
 * formatter does not take such a file over: the tool was told to leave it
 * alone, and policy still says the tool formats it.
 */
export const withoutIgnored = (
  path: string,
  steps: readonly PlanStep[],
  ignored: ReadonlyMap<string, ReadonlySet<string>> | undefined
): { readonly kept: PlanStep[]; readonly ignored: Ignored[] } => {
  const passes = ({ adapter }: PlanStep): boolean =>
    ignored?.get(adapter)?.has(path) === true;
  return {
    ignored: steps
      .filter(passes)
      .map(({ adapter, tool }) => ({ adapter, tool })),
    kept: steps.filter((step) => !passes(step)),
  };
};
