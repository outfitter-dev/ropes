import type { AdapterDescriptor } from "../adapters/adapter.ts";
import { parseRecordedKey, recordedKey } from "../contracts/baseline.ts";
import type { Recorded } from "../contracts/baseline.ts";
import type { Finding } from "../contracts/finding.ts";
import type { Plan, PlannedPath } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";

/** Counts of one rule in one file, by the project whose step found them. */
export type ByProject = ReadonlyMap<string | undefined, number>;

/** By path, then by `<tool>/<rule>`, then by project. */
export type Tally = ReadonlyMap<string, ReadonlyMap<string, ByProject>>;

/** The rule of a finding as the record names it, without a project. */
export const ruleOf = (finding: Finding): string =>
  `${finding.source}/${finding.rule}`;

/** The tool a recorded rule starts with, and the rule as the tool names it. */
export const splitRule = (
  rule: string
): { readonly id: string; readonly tool: string } => {
  const slash = rule.indexOf("/");
  return { id: rule.slice(slash + 1), tool: rule.slice(0, slash) };
};

export const tally = (
  steps: readonly StepResult[],
  wanted: (finding: Finding) => boolean
): Tally => {
  const found = new Map<string, Map<string, Map<string | undefined, number>>>();
  for (const { findings, project } of steps) {
    for (const finding of findings.filter(wanted)) {
      const rules =
        found.get(finding.path) ??
        new Map<string, Map<string | undefined, number>>();
      const projects =
        rules.get(ruleOf(finding)) ?? new Map<string | undefined, number>();
      projects.set(project, (projects.get(project) ?? 0) + 1);
      rules.set(ruleOf(finding), projects);
      found.set(finding.path, rules);
    }
  }
  return found;
};

export interface Share {
  readonly count: number;
  readonly key: string;
}

/**
 * Which recorded counts one project's findings of a rule use up. The
 * project's own count comes first. A count recorded without a project covers
 * what is left of every project together, as it did before counts could name
 * one. `several` says how to name findings no count covers yet.
 */
export const sharesOf = (
  recorded: Recorded,
  rule: string,
  project: string | undefined,
  count: number,
  several: boolean
): Share[] => {
  const own = recordedKey(rule, project);
  const allowed = project === undefined ? 0 : (recorded[own] ?? 0);
  if (recorded[rule] === undefined) {
    return [{ count, key: several || allowed > 0 ? own : rule }];
  }
  const mine = Math.min(count, allowed);
  return [
    { count: mine, key: own },
    { count: count - mine, key: rule },
  ].filter((share) => share.count > 0);
};

/** Every count of one file, under the keys a record holds them by. */
export const countsByKey = (
  recorded: Recorded,
  rules: ReadonlyMap<string, ByProject> | undefined,
  several: (rule: string) => boolean
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const [rule, projects] of rules ?? []) {
    for (const [project, count] of projects) {
      for (const share of sharesOf(
        recorded,
        rule,
        project,
        count,
        several(rule)
      )) {
        counts.set(share.key, (counts.get(share.key) ?? 0) + share.count);
      }
    }
  }
  return counts;
};

/** Whether the plan runs the tool of a rule once for each of several projects. */
export const severalProjects = (plan: Plan): ((rule: string) => boolean) => {
  const projects = new Map<string, Set<string>>();
  for (const { adapter, project } of plan.batches) {
    if (project !== undefined) {
      projects.set(
        adapter,
        (projects.get(adapter) ?? new Set<string>()).add(project)
      );
    }
  }
  return (rule) => (projects.get(splitRule(rule).tool)?.size ?? 0) > 1;
};

/**
 * Whether the plan runs the tool of a recorded count on a file. The project
 * does not matter: one that was renamed, removed or narrowed reports nothing
 * there any more, and its count has to be able to come down.
 */
export const planned = (entry: PlannedPath, key: string): boolean => {
  const { tool } = splitRule(parseRecordedKey(key).rule);
  return entry.steps.some((step) => step.adapter === tool);
};

/**
 * Whether a count belongs to a project the config no longer names. While the
 * tool still runs by project, nothing can report under that name again,
 * whichever files the project held. A tool with no project left, such as one
 * that is switched off, keeps its counts.
 */
export const retiredBy = (
  descriptors: readonly Pick<AdapterDescriptor, "id" | "project">[]
): ((key: string) => boolean) => {
  const bound = descriptors.filter(({ project }) => project !== undefined);
  const tools = new Set(bound.map(({ id }) => id));
  const named = new Set(
    bound.map(({ id, project }) => recordedKey(id, project?.file))
  );
  return (key) => {
    const { project, rule } = parseRecordedKey(key);
    const { tool } = splitRule(rule);
    return (
      project !== undefined &&
      tools.has(tool) &&
      !named.has(recordedKey(tool, project))
    );
  };
};

/** The record without retired counts, and how many findings those held. */
export const withoutRetired = (
  current: ReadonlyMap<string, Recorded>,
  held: ReadonlySet<string>,
  retired: (key: string) => boolean
): {
  readonly current: ReadonlyMap<string, Recorded>;
  readonly lowered: number;
} => {
  let lowered = 0;
  const kept = new Map<string, Recorded>();
  for (const [file, recorded] of current) {
    const left: Record<string, number> = {};
    for (const [key, count] of Object.entries(recorded)) {
      if (!held.has(file) && retired(key)) {
        lowered += count;
      } else {
        left[key] = count;
      }
    }
    if (Object.keys(left).length > 0) {
      kept.set(file, left);
    }
  }
  return { current: kept, lowered };
};

/**
 * Moves counts recorded without a project to the projects that still report
 * them. The total never changes: what no project reports stays under the
 * plain rule, for the usual upkeep to lower. When the projects report more
 * than the count allows, nothing says which findings are new, so the count
 * stays whole unless `accepting` records them all anyway.
 */
export const splitByProject = (
  recorded: Recorded,
  present: ReadonlyMap<string, ByProject> | undefined,
  on: {
    readonly accepting: (rule: string) => boolean;
    readonly splits: (rule: string) => boolean;
  }
): { readonly moved: number; readonly recorded: Recorded } => {
  const next = new Map(Object.entries(recorded));
  let moved = 0;
  for (const [rule, projects] of present ?? []) {
    const shared = recorded[rule];
    if (shared === undefined || !on.splits(rule)) {
      continue;
    }
    const wanted = [...projects].flatMap(([project, count]) => {
      const key = recordedKey(rule, project);
      const over = count - (recorded[key] ?? 0);
      return project === undefined || over <= 0 ? [] : [{ key, over }];
    });
    const total = wanted.reduce((sum, { over }) => sum + over, 0);
    if (total > shared && !on.accepting(rule)) {
      continue;
    }
    let left = shared;
    for (const { key, over } of wanted) {
      const taken = Math.min(over, left);
      if (taken > 0) {
        next.set(key, (next.get(key) ?? 0) + taken);
        left -= taken;
      }
    }
    moved += shared - left;
    if (left > 0) {
      next.set(rule, left);
    } else {
      next.delete(rule);
    }
  }
  return { moved, recorded: Object.fromEntries(next) };
};
