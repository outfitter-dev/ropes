import { ceilingSupersedes } from "../contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import type { StepResult } from "../contracts/result.ts";
import type { RulesBaselineReport } from "../contracts/rules-report.ts";
import type { NextRecord } from "../runner/baseline-record.ts";
import { pathProblem } from "./baseline.ts";

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** Says why the record changes when no count goes up or down. */
export const movedNotes = (moved: number): string[] =>
  moved === 0
    ? []
    : [
        `${plural(moved, "recorded finding is", "recorded findings are")} now counted for the project that reports ${moved === 1 ? "it" : "them"}, so a fix in one project cannot make room for a new finding in another.`,
      ];

export const looseNotes = (
  next: NextRecord,
  ceilings?: CeilingsRecord
): string[] => [
  ...(next.pending.some(({ path, rule }) =>
    ceilingSupersedes(ceilings, path, rule)
  )
    ? [
        "A numeric ceiling takes precedence over any stored max-lines count for that file. `--accept-new` cannot raise the limit.",
      ]
    : []),
  ...movedNotes(next.moved),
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

export const notesOf = (
  steps: readonly StepResult[],
  first: boolean
): string[] => {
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

export const totalOf = (
  entries: Record<string, Recorded>
): RulesBaselineReport["recorded"] => ({
  files: Object.keys(entries).length,
  findings: Object.values(entries)
    .flatMap((rules) => Object.values(rules))
    .reduce((sum, count) => sum + count, 0),
});
