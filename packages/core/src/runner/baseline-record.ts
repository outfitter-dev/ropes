import { BASELINE_FILE, ceilingSupersedes } from "../contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import type { Finding } from "../contracts/finding.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import type { PendingRecord } from "../contracts/rules-report.ts";
import {
  checkedBy,
  recordedRule,
  recordedRuleId,
  recordedTool,
  shippedBy,
} from "./baseline.ts";

export interface NextRecord {
  /** Findings the record gains. */
  readonly accepted: number;
  readonly entries: Record<string, Recorded>;
  /** Recorded findings a completed check no longer reports. */
  readonly lowered: number;
  /** Findings the effective record cannot cover. */
  readonly pending: PendingRecord[];
  /** Lowerings left alone because only confirmed ones were asked for. */
  readonly skipped: number;
  /**
   * Rules Ropes does not ship that were recorded in two files or more and
   * now have no count and no finding anywhere. A changed scope looks like
   * this.
   */
  readonly silent: string[];
  /**
   * The part of `lowered` under rules Ropes does not ship. The tool reported
   * fewer, and nothing says whether a finding was fixed or the rule stopped
   * looking.
   */
  readonly unconfirmed: number;
}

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
  for (const step of steps) {
    for (const finding of step.findings) {
      if (wanted(finding)) {
        const rules = found.get(finding.path) ?? new Map<string, number>();
        const rule = recordedRule(finding, step.project);
        rules.set(rule, (rules.get(rule) ?? 0) + 1);
        found.set(finding.path, rules);
      }
    }
  }
  return found;
};

/**
 * Keeps what Ropes cannot confirm about a run: lowerings under rules it does
 * not ship, and such rules that went quiet everywhere.
 */
const watch = (
  plan: Plan,
  carried: Iterable<Recorded>,
  confirmedOnly: boolean
) => {
  const shippedRule = shippedBy(plan);
  const shipped = (rule: string): boolean =>
    shippedRule(recordedTool(rule), recordedRuleId(rule));
  const loose = new Map<string, { files: number; left: number }>();
  // Rules a file the plan leaves alone still records.
  const alive = new Set([...carried].flatMap((kept) => Object.keys(kept)));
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
    readonly ceilings?: CeilingsRecord | undefined;
    readonly gone: ReadonlySet<string>;
    /** Files absent on purpose. Their entries stay exactly as recorded. */
    readonly held?: ReadonlySet<string>;
    /** Lower a count only under a rule the plan shows ran. */
    readonly confirmedOnly?: boolean;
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
  const accepting = options.acceptNew || current === undefined;
  const held = options.held ?? new Set<string>();
  const planned = new Map(plan.paths.map((entry) => [entry.path, entry]));
  const entries = new Map<string, Recorded>(
    [...(current ?? [])].filter(
      ([file]) =>
        held.has(file) || (!planned.has(file) && !options.gone.has(file))
    )
  );
  const watched = watch(plan, entries.values(), options.confirmedOnly === true);
  const pending: PendingRecord[] = [];
  let accepted = 0;
  let lowered = 0;
  for (const [file, entry] of planned) {
    if (held.has(file)) {
      continue;
    }
    const before = current?.get(file) ?? {};
    const now = found.get(file) ?? new Map<string, number>();
    const there = present.get(file) ?? new Map<string, number>();
    const next: [string, number][] = [];
    for (const rule of new Set([...Object.keys(before), ...now.keys()])) {
      const recorded = before[rule] ?? 0;
      const count = now.get(rule) ?? 0;
      const limited = ceilingSupersedes(options.ceilings, file, rule);
      const tool = recordedTool(rule);
      const free = settle(recorded, count, there.get(rule) ?? 0, {
        accepting: accepting && !limited,
        ran: () =>
          entry.steps.some((step) => step.adapter === tool) &&
          checked(tool, file, recordedRuleId(rule)),
      });
      const kept = watched.hold(rule, recorded, free);
      accepted += Math.max(kept - recorded, 0);
      lowered += Math.max(recorded - kept, 0);
      watched.note(rule, { count, recorded }, kept);
      // The stored count still follows normal upkeep, even when the plan ignores it.
      const allowed = limited ? 0 : kept;
      if (count > allowed) {
        pending.push({ found: count, path: file, recorded: allowed, rule });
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
    ...watched.result(),
  };
};
