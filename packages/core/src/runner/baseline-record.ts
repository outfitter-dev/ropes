import {
  BASELINE_FILE,
  ceilingSupersedes,
  parseRecordedKey,
} from "../contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import type { Finding } from "../contracts/finding.ts";
import type { Plan } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import type { PendingRecord } from "../contracts/rules-report.ts";
import {
  countsByKey,
  planned as plannedFor,
  severalProjects,
  splitByProject,
  splitRule,
  tally,
  withoutRetired,
} from "./baseline-keys.ts";
import { watch } from "./baseline-watch.ts";
import { checkedBy } from "./baseline.ts";

export interface NextRecord {
  /** Findings the record gains. */
  readonly accepted: number;
  readonly entries: Record<string, Recorded>;
  /** Recorded findings a completed check no longer reports. */
  readonly lowered: number;
  /** Recorded findings now counted for the project that reports them. */
  readonly moved: number;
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
  record: ReadonlyMap<string, Recorded> | undefined,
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
    /** True for a count of a project the config no longer names. */
    readonly retired?: ((key: string) => boolean) | undefined;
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
  const accepting = options.acceptNew || record === undefined;
  const held = options.held ?? new Set<string>();
  const { current, lowered: retired } = withoutRetired(
    record ?? new Map<string, Recorded>(),
    held,
    options.retired ?? (() => false)
  );
  const planned = new Map(plan.paths.map((entry) => [entry.path, entry]));
  const entries = new Map<string, Recorded>(
    [...current].filter(
      ([file]) =>
        held.has(file) || (!planned.has(file) && !options.gone.has(file))
    )
  );
  const watched = watch(plan, entries.values(), options.confirmedOnly === true);
  const pending: PendingRecord[] = [];
  const several = severalProjects(plan);
  let accepted = 0;
  let lowered = retired;
  let moved = 0;
  for (const [file, entry] of planned) {
    if (held.has(file)) {
      continue;
    }
    const ran = (rule: string): boolean => {
      const { id, tool } = splitRule(rule);
      return checked(tool, file, id);
    };
    const accepts = (rule: string): boolean =>
      accepting && !ceilingSupersedes(options.ceilings, file, rule);
    const split = splitByProject(current.get(file) ?? {}, present.get(file), {
      accepting: accepts,
      splits: (rule) =>
        options.confirmedOnly !== true && several(rule) && ran(rule),
    });
    const before = split.recorded;
    moved += split.moved;
    const now = countsByKey(before, found.get(file), several);
    const there = countsByKey(before, present.get(file), several);
    const next: [string, number][] = [];
    for (const key of new Set([...Object.keys(before), ...now.keys()])) {
      const { rule } = parseRecordedKey(key);
      const recorded = before[key] ?? 0;
      const count = now.get(key) ?? 0;
      const limited = ceilingSupersedes(options.ceilings, file, rule);
      const free = settle(recorded, count, there.get(key) ?? 0, {
        accepting: accepts(rule),
        ran: () => plannedFor(entry, key) && ran(rule),
      });
      const kept = watched.hold(rule, recorded, free);
      accepted += Math.max(kept - recorded, 0);
      lowered += Math.max(recorded - kept, 0);
      watched.note(rule, { count, recorded }, kept);
      // The stored count still follows normal upkeep, even when the plan ignores it.
      const allowed = limited ? 0 : kept;
      if (count > allowed) {
        pending.push({
          found: count,
          path: file,
          recorded: allowed,
          rule: key,
        });
      }
      if (kept > 0) {
        next.push([key, kept]);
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
    moved,
    pending,
    ...watched.result(),
  };
};
