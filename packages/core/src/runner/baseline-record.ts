import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { Recorded } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import type { Finding } from "../contracts/finding.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import type { PendingRecord } from "../contracts/rules-report.ts";
import { checkedBy, shippedBy } from "./baseline.ts";

export interface NextRecord {
  /** Findings the record gains. */
  readonly accepted: number;
  readonly entries: Record<string, Recorded>;
  /** Recorded findings a completed check no longer reports. */
  readonly lowered: number;
  /** Findings beyond the record that were not asked for. */
  readonly pending: PendingRecord[];
  /**
   * Rules Ropes does not ship that report nothing in any file they were
   * recorded for, two files or more. A changed scope looks like this.
   */
  readonly silent: string[];
  /**
   * The part of `lowered` under rules Ropes does not ship. The tool reported
   * fewer, and nothing says whether a finding was fixed or the rule stopped
   * looking.
   */
  readonly unconfirmed: number;
}

/** Rules that fell to nothing in every file that recorded them. */
const silentIn = (
  seen: ReadonlyMap<string, { files: number; left: number }>
): string[] =>
  [...seen]
    .filter(([, { files, left }]) => files > 1 && left === 0)
    .map(([rule]) => rule)
    .toSorted();

/** Blocking by policy: not advisory, or advisory only because of the record. */
const counts = (finding: Finding): boolean => {
  const { enforcement } = finding;
  return (
    toolOwned(finding.rule) &&
    (enforcement?.level !== "advisory" ||
      (enforcement.source.kind === "file" &&
        enforcement.source.file === BASELINE_FILE))
  );
};

const sorted = <T>(entries: readonly [string, T][]): [string, T][] =>
  entries.toSorted(([left], [right]) => {
    if (left === right) {
      return 0;
    }
    return left < right ? -1 : 1;
  });

const tally = (
  steps: readonly StepResult[],
  wanted: (finding: Finding) => boolean
): Map<string, Map<string, number>> => {
  const found = new Map<string, Map<string, number>>();
  for (const finding of steps.flatMap((step) => step.findings)) {
    if (wanted(finding)) {
      const rules = found.get(finding.path) ?? new Map<string, number>();
      const rule = `${finding.source}/${finding.rule}`;
      rules.set(rule, (rules.get(rule) ?? 0) + 1);
      found.set(finding.path, rules);
    }
  }
  return found;
};

/**
 * The count to keep for one rule in one file: `blocking` findings policy
 * would block, and `left` findings of any level the file still holds.
 */
const settle = (
  recorded: number,
  blocking: number,
  left: number,
  on: { readonly accepting: boolean; readonly ran: () => boolean }
): number => {
  if (blocking > recorded) {
    return on.accepting ? blocking : recorded;
  }
  return left < recorded && on.ran() ? left : recorded;
};

/**
 * The record a whole-repository run supports. A count comes down when its
 * rule was checked and reports fewer findings of any level. It goes up, and a rule or file is
 * added, only when `acceptNew` asks, or when there is no record yet. A file
 * the plan leaves alone keeps its entry. A file in `gone` loses it.
 */
export const nextRecord = (
  plan: Plan,
  steps: readonly StepResult[],
  current: ReadonlyMap<string, Recorded> | undefined,
  options: {
    readonly acceptNew: boolean;
    readonly gone: ReadonlySet<string>;
    /** False for a path the record's reader would refuse. */
    readonly names?: (file: string) => boolean;
  }
): NextRecord => {
  const named = options.names ?? (() => true);
  const found = tally(
    steps,
    (finding) => counts(finding) && named(finding.path)
  );
  // A rule the config holds at advisory still has its findings. Only fewer
  // findings of any level say that one was fixed.
  const present = tally(steps, (finding) => toolOwned(finding.rule));
  const checked = checkedBy(plan, steps);
  const shipped = shippedBy(plan);
  const loose = new Map<string, { files: number; left: number }>();
  let unconfirmed = 0;
  const accepting = options.acceptNew || current === undefined;
  const planned = new Map(plan.paths.map((entry) => [entry.path, entry]));
  const entries = new Map<string, Recorded>(
    [...(current ?? [])].filter(
      ([file]) => !planned.has(file) && !options.gone.has(file)
    )
  );
  const pending: PendingRecord[] = [];
  let accepted = 0;
  let lowered = 0;
  for (const [file, entry] of planned) {
    const before = current?.get(file) ?? {};
    const now = found.get(file) ?? new Map<string, number>();
    const there = present.get(file) ?? new Map<string, number>();
    const next: [string, number][] = [];
    for (const rule of new Set([...Object.keys(before), ...now.keys()])) {
      const recorded = before[rule] ?? 0;
      const count = now.get(rule) ?? 0;
      const tool = rule.slice(0, rule.indexOf("/"));
      const kept = settle(recorded, count, there.get(rule) ?? 0, {
        accepting,
        ran: () =>
          entry.steps.some((step) => step.adapter === tool) &&
          checked(tool, file, rule.slice(tool.length + 1)),
      });
      accepted += Math.max(kept - recorded, 0);
      lowered += Math.max(recorded - kept, 0);
      if (recorded > 0 && !shipped(tool, rule.slice(tool.length + 1))) {
        unconfirmed += Math.max(recorded - kept, 0);
        const seen = loose.get(rule) ?? { files: 0, left: 0 };
        loose.set(rule, { files: seen.files + 1, left: seen.left + kept });
      }
      if (count > recorded && !accepting) {
        pending.push({ found: count, path: file, recorded, rule });
      }
      if (kept > 0) {
        next.push([rule, kept]);
      }
    }
    if (next.length > 0) {
      entries.set(file, Object.fromEntries(sorted(next)));
    }
  }
  return {
    accepted,
    entries: Object.fromEntries(sorted([...entries])),
    lowered,
    pending,
    silent: silentIn(loose),
    unconfirmed,
  };
};
