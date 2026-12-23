import { availableParallelism } from "node:os";

import type { Adapter } from "../adapters/adapter.ts";
import type { AllowedCode } from "../adapters/replaced.ts";
import type { ComparedRules } from "../contracts/compare.ts";
import { wantedAt } from "../policy/packs.ts";
import { runConcurrent } from "../runner/concurrent.ts";
import { handedTo } from "./compare-findings.ts";
import { rowOf, unfit } from "./compare-fit.ts";
import type { Prepared } from "./prepare.ts";

const compareOne = async (
  adapter: Adapter,
  mine: readonly string[],
  prepared: Prepared,
  strict: boolean,
  allowed: AllowedCode
): Promise<ComparedRules | null> => {
  const { tool } = adapter.descriptor;
  const old = await adapter.replacedRules?.(prepared.root.root, allowed);
  if (old === undefined || old === null) {
    return null;
  }
  const ranCode = old.ran === undefined ? {} : { ranCode: old.ran };
  const unread = (reason: string): ComparedRules => ({
    ...rowOf(adapter.descriptor),
    differences: [],
    notes: [],
    ...ranCode,
    reason,
    replaces: old.tool,
    status: "incomplete",
    tool,
  });
  if (!old.ok) {
    return unread(old.reason);
  }
  // The settings count only from the tool `check` would run.
  const wanted = wantedAt(adapter.descriptor, prepared.config);
  const on = mine.some((file) => wanted(file).on);
  const problem = await unfit(
    { adapter, mine: new Set(mine), on },
    prepared,
    strict
  );
  if (problem !== undefined) {
    return unread(problem);
  }
  return {
    ...rowOf(adapter.descriptor),
    differences: old.differences,
    file: old.file,
    notes: old.notes,
    ...ranCode,
    replaces: old.tool,
    status:
      old.differences.length + old.notes.length === 0 ? "same" : "differs",
    tool,
  };
};

/**
 * For each check that took over from another tool whose config is still
 * here, sets the rules of that config beside the ones the check's own tool
 * resolves. The old config is read, and the old tool is never run. A config
 * that is a script is read only as far as `allowedOf` lets it run. A check
 * the plan hands no file has nothing to compare.
 */
export const compareRules = async (
  prepared: Prepared,
  there: ReadonlySet<string>,
  strict: boolean,
  allowedOf: (adapter: Adapter) => AllowedCode
): Promise<ComparedRules[]> => {
  const answers = await runConcurrent(
    prepared.adapters.filter((adapter) => adapter.replacedRules !== undefined),
    availableParallelism(),
    async (adapter) => {
      const mine = handedTo(adapter, prepared, there);
      return mine.length === 0
        ? null
        : await compareOne(adapter, mine, prepared, strict, allowedOf(adapter));
    }
  );
  return answers.flatMap((answer) => (answer === null ? [] : [answer]));
};
