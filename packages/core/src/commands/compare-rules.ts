import type { Adapter } from "../adapters/adapter.ts";
import type { ComparedRules } from "../contracts/compare.ts";
import { wantedAt } from "../policy/packs.ts";
import { handedTo } from "./compare-findings.ts";
import { unfit } from "./compare-fit.ts";
import type { Prepared } from "./prepare.ts";

const compareOne = async (
  adapter: Adapter,
  mine: readonly string[],
  prepared: Prepared,
  strict: boolean
): Promise<ComparedRules | null> => {
  const { id, tool } = adapter.descriptor;
  const old = await adapter.replacedRules?.(prepared.root.root);
  if (old === undefined || old === null) {
    return null;
  }
  const unread = (reason: string): ComparedRules => ({
    adapter: id,
    differences: [],
    notes: [],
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
    adapter: id,
    differences: old.differences,
    file: old.file,
    notes: old.notes,
    replaces: old.tool,
    status:
      old.differences.length + old.notes.length === 0 ? "same" : "differs",
    tool,
  };
};

/**
 * For each check that took over from another tool whose config is still
 * here, sets the rules of that config beside the ones the check's own tool
 * resolves. The old config is read, and the old tool is never run. A check
 * the plan hands no file has nothing to compare.
 */
export const compareRules = async (
  prepared: Prepared,
  there: ReadonlySet<string>,
  strict: boolean
): Promise<ComparedRules[]> => {
  const answers = await Promise.all(
    prepared.adapters
      .filter((adapter) => adapter.replacedRules !== undefined)
      .map(async (adapter) => {
        const mine = handedTo(adapter, prepared, there);
        return mine.length === 0
          ? null
          : await compareOne(adapter, mine, prepared, strict);
      })
  );
  return answers.flatMap((answer) => (answer === null ? [] : [answer]));
};
