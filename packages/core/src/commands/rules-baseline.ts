import { lstat } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE, BASELINE_VERSION } from "../contracts/baseline.ts";
import type { Recorded } from "../contracts/baseline.ts";
import type { RopesConfig } from "../contracts/config.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import type { StepResult } from "../contracts/result.ts";
import type { RulesBaselineReport } from "../contracts/rules-report.ts";
import { unifiedDiff } from "../render/diff.ts";
import { nextRecord } from "../runner/baseline-record.ts";
import type { NextRecord } from "../runner/baseline-record.ts";
import { runPlan } from "../runner/run.ts";
import { pathProblem, readBaseline } from "./baseline.ts";
import type { Operation, ReadRequest } from "./command.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps } from "./prepare.ts";
import { protectedWriteAt } from "./protected-config.ts";
import { outside } from "./relocate.ts";
import { toolIgnores } from "./tool-ignores.ts";

export interface RulesBaselineRequest extends ReadRequest {
  /** Let the record gain findings, rules and files it does not hold. */
  readonly acceptNew?: boolean;
  /** Write the record, which is otherwise only shown. */
  readonly yes?: boolean;
}

const unusable = (error: string): Operation<never> => ({ error, ok: false });

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const looseNotes = (next: NextRecord): string[] => [
  ...(next.unconfirmed === 0
    ? []
    : [
        `${plural(next.unconfirmed, "finding taken out belongs", "findings taken out belong")} to rules Ropes does not ship. For those Ropes knows only that the tool reported fewer findings, and a rule that stopped applying to a file looks the same as a fix.`,
      ]),
  ...next.silent.map(
    (rule) =>
      `${rule} was recorded in several files and now reports nothing anywhere. If its scope or the tool's config changed, the findings are still there, and they block again once the rule sees those files.`
  ),
];

const notesOf = (steps: readonly StepResult[], first: boolean): string[] => {
  const unfinished = steps.filter(
    (step) => step.status === "incomplete"
  ).length;
  const beyond = steps
    .flatMap((step) => step.findings)
    .filter(
      (finding) =>
        finding.enforcement?.level !== "advisory" &&
        (!toolOwned(finding.rule) || pathProblem(finding.path) !== undefined)
    ).length;
  return [
    ...(unfinished === 0
      ? []
      : [
          `${plural(unfinished, "step", "steps")} could not run, so the run is incomplete. ${first ? "A first record needs every check to run, so none is written." : "A count is not lowered for a check that did not run."} \`rope check\` says which.`,
        ]),
    ...(beyond === 0
      ? []
      : [
          `${plural(beyond, "blocking finding is", "blocking findings are")} of a kind or in a file a record cannot name, so \`rope check\` still reports ${beyond === 1 ? "it" : "them"}.`,
        ]),
  ];
};

/** Why Ropes must not write the record at its path, if anything says so. */
const blocked = async (
  root: string,
  target: string,
  config: RopesConfig
): Promise<string | undefined> => {
  const beyond = await outside(root, [{ path: BASELINE_FILE }]);
  if (beyond !== undefined) {
    return `${beyond} leads outside the repository, so Ropes will not write it.`;
  }
  const delegated = await protectedWriteAt(root, config, [BASELINE_FILE]);
  if (delegated !== undefined) {
    return delegated;
  }
  const found = await lstat(target).catch(() => null);
  if (found === null || found.isFile()) {
    return undefined;
  }
  return `${BASELINE_FILE} is ${found.isSymbolicLink() ? "a link" : "not a file"}, so Ropes will not write it.`;
};

const totalOf = (
  entries: Record<string, Recorded>
): RulesBaselineReport["recorded"] => ({
  files: Object.keys(entries).length,
  findings: Object.values(entries)
    .flatMap((rules) => Object.values(rules))
    .reduce((sum, count) => sum + count, 0),
});

/** Recorded files the plan leaves alone and that are no longer there. */
const goneFrom = async (
  root: string,
  recorded: Iterable<string>,
  planned: ReadonlySet<string>
): Promise<string[]> => {
  const unplanned = [...recorded].filter((file) => !planned.has(file));
  const there = await Promise.all(
    unplanned.map((file) => Bun.file(path.join(root, file)).exists())
  );
  return unplanned.filter((_, index) => there[index] !== true);
};

const CHANGED = "The record changed during the run. Run the command again.";

/**
 * `rope rules baseline` records the findings a whole-repository check
 * reports and policy would block, so that only new ones block afterwards.
 * It only shows the change, and writes it with `--yes`. Once a record
 * exists it only comes down, unless `--accept-new` asks for more. The
 * record is the only file it writes.
 */
export const recordBaseline = async (
  request: RulesBaselineRequest,
  deps: CommandDeps
): Promise<Operation<RulesBaselineReport>> => {
  const prepared = await prepare(
    { ...request, paths: [] },
    deps,
    false,
    undefined,
    toolIgnores
  );
  if (!prepared.ok) {
    return prepared;
  }
  const { adapters, plan, root } = prepared.value;
  const target = path.join(root.root, BASELINE_FILE);
  const refused = await blocked(root.root, target, prepared.value.config);
  if (refused !== undefined) {
    return unusable(refused);
  }
  const result = await runPlan(plan, adapters, { mode: "check" });
  const current = await readBaseline(root.root);
  if (!current.ok) {
    return current;
  }
  const record = current.value;
  if (record?.sha256 !== plan.baseline?.sha256) {
    return unusable(CHANGED);
  }
  const dropped = await goneFrom(
    root.root,
    record?.entries.keys() ?? [],
    new Set(plan.paths.map((entry) => entry.path))
  );
  const incomplete = result.outcome === "incomplete";
  const first = record === undefined;
  // A first record takes every finding, so it needs every check to have run.
  const next =
    incomplete && first
      ? {
          accepted: 0,
          entries: {},
          lowered: 0,
          pending: [],
          silent: [],
          unconfirmed: 0,
        }
      : nextRecord(plan, result.steps, record?.entries, {
          acceptNew: request.acceptNew === true,
          gone: new Set(dropped),
          names: (file) => pathProblem(file) === undefined,
        });
  const handle = Bun.file(target);
  const before = (await handle.exists()) ? await handle.text() : "";
  const text = `${JSON.stringify(
    { entries: next.entries, version: BASELINE_VERSION },
    null,
    2
  )}\n`;
  const same =
    (!first || incomplete) &&
    next.accepted === 0 &&
    next.lowered === 0 &&
    dropped.length === 0;
  const written = request.yes === true && !same;
  if (written) {
    await Bun.write(target, text);
  }
  return {
    ok: true,
    value: {
      accepted: next.accepted,
      action: "baseline",
      diff: same ? "" : unifiedDiff(BASELINE_FILE, before, text),
      dropped,
      file: BASELINE_FILE,
      incomplete,
      lowered: next.lowered,
      notes: [...notesOf(result.steps, first), ...looseNotes(next)],
      pending: next.pending,
      recorded: totalOf(next.entries),
      schemaVersion: SCHEMA_VERSION,
      silent: next.silent,
      unconfirmed: next.unconfirmed,
      written,
    },
  };
};
