import type { Adapter } from "../adapters/adapter.ts";
import type { AllowedCode } from "../adapters/replaced.ts";
import type { ComparedFindings, Occurrence } from "../contracts/compare.ts";
import { wantedAt } from "../policy/packs.ts";
import { unfit } from "./compare-fit.ts";
import type { Prepared } from "./prepare.ts";

const key = ({ line, path, rule }: Occurrence): string =>
  JSON.stringify([path, line, rule]);

/** A rule reported twice on a line counts twice. One match uses up one. */
const without = (
  source: readonly Occurrence[],
  other: readonly Occurrence[]
): Occurrence[] => {
  const counts = new Map<string, number>();
  for (const finding of other) {
    counts.set(key(finding), (counts.get(key(finding)) ?? 0) + 1);
  }
  return source.filter((finding) => {
    const count = counts.get(key(finding)) ?? 0;
    counts.set(key(finding), count - 1);
    return count <= 0;
  });
};

const status = (
  replacedOnly: number,
  ropesOnly: number
): ComparedFindings["status"] => {
  if (replacedOnly > 0) {
    return "differs";
  }
  return ropesOnly > 0 ? "additions" : "same";
};

const compareOne = async (
  adapter: Adapter,
  mine: readonly string[],
  prepared: Prepared,
  strict: boolean,
  allowed: AllowedCode
): Promise<ComparedFindings | null> => {
  const { id, tool } = adapter.descriptor;
  const { root } = prepared.root;
  const old = await adapter.replaces?.(root, mine, allowed);
  if (old === undefined || old === null) {
    return null;
  }
  const ranCode = old.ran === undefined ? {} : { ranCode: old.ran };
  const unread = (reason: string): ComparedFindings => ({
    adapter: id,
    both: 0,
    files: mine.length,
    ...ranCode,
    reason,
    replacedOnly: [],
    replaces: old.tool,
    ropesOnly: [],
    status: "incomplete",
    tool,
  });
  if (!old.ok) {
    return unread(old.reason);
  }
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
  const outcomes = await adapter.check({ package: ".", paths: mine, root });
  const stuck = outcomes.find(
    (outcome) => outcome.status !== "passed" && outcome.status !== "findings"
  );
  if (stuck !== undefined || outcomes.length !== mine.length) {
    return unread(
      stuck?.reason ?? `${tool} did not answer for every file it was given`
    );
  }
  const ours = outcomes.flatMap(({ findings }) =>
    findings.map((finding) => ({
      line: finding.range.start.line,
      path: finding.path,
      rule: finding.rule.toUpperCase(),
    }))
  );
  const replacedOnly = without(old.findings, ours);
  const ropesOnly = without(ours, old.findings);
  return {
    adapter: id,
    both: old.findings.length - replacedOnly.length,
    files: mine.length,
    ...ranCode,
    replacedOnly,
    replaces: old.tool,
    ropesOnly,
    status: status(replacedOnly.length, ropesOnly.length),
    tool,
  };
};

/** The files of the run that the plan hands to one check, and that exist. */
export const handedTo = (
  adapter: Adapter,
  prepared: Prepared,
  there: ReadonlySet<string>
): string[] =>
  prepared.plan.paths
    .filter(
      (entry) =>
        entry.skipped === undefined &&
        entry.steps.some(
          (step) =>
            step.adapter === adapter.descriptor.id && step.setup !== true
        )
    )
    .map((entry) => entry.path)
    .filter(
      (file) =>
        there.has(file) || adapter.descriptor.project?.inputs.has(file) === true
    );

/**
 * For each check that took over from another tool the repository still has
 * set up, runs both on the files the plan hands that check and sets their
 * findings side by side, by file, line and rule. Both run as checks. The
 * old tool runs the repository's code only as far as `allowedOf` lets it.
 */
export const compareFindings = async (
  prepared: Prepared,
  there: ReadonlySet<string>,
  strict: boolean,
  allowedOf: (adapter: Adapter) => AllowedCode
): Promise<ComparedFindings[]> => {
  const answers = await Promise.all(
    prepared.adapters
      .filter((adapter) => adapter.replaces !== undefined)
      .map(async (adapter) => {
        const mine = handedTo(adapter, prepared, there);
        return mine.length === 0
          ? null
          : await compareOne(
              adapter,
              mine,
              prepared,
              strict,
              allowedOf(adapter)
            );
      })
  );
  return answers.flatMap((answer) => (answer === null ? [] : [answer]));
};
