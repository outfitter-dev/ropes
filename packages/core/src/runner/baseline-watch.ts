import { parseRecordedKey } from "../contracts/baseline.ts";
import type { Recorded } from "../contracts/baseline.ts";
import type { Plan } from "../contracts/plan.ts";
import { splitRule } from "./baseline-keys.ts";
import { shippedBy } from "./baseline.ts";

/**
 * Rules that fell to nothing in every file that recorded them. A rule in
 * `alive` still has a count or a finding somewhere, so it is running.
 */
const silentIn = (
  seen: ReadonlyMap<string, { files: number; left: number }>,
  alive: ReadonlySet<string>
): string[] =>
  [...seen]
    .filter(
      ([rule, { files, left }]) => files > 1 && left === 0 && !alive.has(rule)
    )
    .map(([rule]) => rule)
    .toSorted();

/**
 * Keeps what Ropes cannot confirm about a run: lowerings under rules it does
 * not ship, and such rules that went quiet everywhere.
 */
export const watch = (
  plan: Plan,
  carried: Iterable<Recorded>,
  confirmedOnly: boolean
) => {
  const shippedRule = shippedBy(plan);
  const shipped = (rule: string): boolean => {
    const { id, tool } = splitRule(rule);
    return shippedRule(tool, id);
  };
  const loose = new Map<string, { files: number; left: number }>();
  // Rules a file the plan leaves alone still records.
  const alive = new Set(
    [...carried].flatMap((kept) =>
      Object.keys(kept).map((key) => parseRecordedKey(key).rule)
    )
  );
  let unconfirmed = 0;
  let skipped = 0;
  return {
    /** The count to keep, once a lowering nothing confirms is set aside. */
    hold: (rule: string, recorded: number, free: number): number => {
      if (!confirmedOnly || free >= recorded || shipped(rule)) {
        return free;
      }
      skipped += recorded - free;
      return recorded;
    },
    note: (
      rule: string,
      was: { readonly count: number; readonly recorded: number },
      kept: number
    ): void => {
      if (kept > 0 || was.count > 0) {
        alive.add(rule);
      }
      if (was.recorded > 0 && !shipped(rule)) {
        unconfirmed += Math.max(was.recorded - kept, 0);
        const seen = loose.get(rule) ?? { files: 0, left: 0 };
        loose.set(rule, { files: seen.files + 1, left: seen.left + kept });
      }
    },
    result: () => ({
      silent: confirmedOnly ? [] : silentIn(loose, alive),
      skipped,
      unconfirmed,
    }),
  };
};
