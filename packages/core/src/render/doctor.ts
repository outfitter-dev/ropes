import type { DoctorReport } from "../contracts/doctor.ts";
import { EXIT_CODE, outcomeOf } from "../contracts/result.ts";
import type { Outcome } from "../contracts/result.ts";
import { pathBlocks } from "./human.ts";
import { describeIdle } from "./idle.ts";
import { toolLine } from "./plan.ts";
import { renderSettings } from "./settings.ts";

/**
 * A tool that cannot run leaves the setup unproven, so incomplete wins. So
 * does a record of unfixed findings that `--fix` could not look after. The
 * rest is read from the steps, as the exit code of every other verb is.
 */
export const doctorOutcome = (report: DoctorReport): Outcome =>
  report.tools.some((tool) => tool.problem !== undefined) ||
  report.baseline?.problem !== undefined ||
  report.baseline?.incomplete === true
    ? "incomplete"
    : outcomeOf([...report.result.steps, ...(report.settings?.steps ?? [])]);

const verdict = (report: DoctorReport, command: string): string => {
  const product = "Ropes";
  const repair = `\`${command} doctor --fix\``;
  const outcome = doctorOutcome(report);
  if (outcome === "clean") {
    return `The ${product} setup is in good shape.`;
  }
  if (outcome === "incomplete") {
    return "Incomplete: a file could not be judged, a tool cannot run, or the record of unfixed findings could not be looked after, so this is not a pass.";
  }
  if (outcomeOf(report.settings?.steps ?? []) === "findings") {
    return `Shared settings disagree. Update the authored settings behind the reported values. For a generated file, edit the tool's settings in the Ropes config and run ${repair}.`;
  }
  return report.fix && !report.dryRun
    ? `Findings remain that ${repair} cannot repair. They need a person.`
    : `The ${product} setup needs repair. Run ${repair}.`;
};

const written = (report: DoctorReport): string[] => {
  if (!report.fix) {
    return [];
  }
  const { changed, diff, dryRun } = report;
  if (dryRun) {
    const note = `Dry run: ${changed.length} ${changed.length === 1 ? "file" : "files"} would change. Nothing was written.`;
    return diff === "" ? [note] : [diff.trimEnd(), note];
  }
  return changed.length === 0
    ? ["No files changed."]
    : [["Changed:", ...changed.map((path) => `  ${path}`)].join("\n")];
};

const packs = ({ notAdopted }: DoctorReport, command: string): string[] =>
  notAdopted.length === 0
    ? []
    : [
        [
          "Rule packs not adopted",
          ...notAdopted.map((name) => `  ${name}`),
          `Run \`${command} rules adopt\` to see the change, and add \`--yes\` to write it.`,
        ].join("\n"),
      ];

const idle = ({ idle: checks = [] }: DoctorReport): string[] =>
  checks.length === 0
    ? []
    : [
        [
          "Checks with no files",
          ...checks.map((one) => `  ${describeIdle(one)}`),
        ].join("\n"),
      ];

const count = (number: number): string =>
  `${number} ${number === 1 ? "finding" : "findings"}`;

const record = (
  { baseline, dryRun }: DoctorReport,
  command: string
): string[] => {
  if (baseline === undefined) {
    return [];
  }
  const { dropped, file, lowered, problem, skipped } = baseline;
  const would = dryRun ? "would be " : "";
  const lines = [
    ...(problem === undefined ? [] : [`  Left alone: ${problem}`]),
    ...(lowered === 0
      ? []
      : [`  ${count(lowered)} no longer reported, ${would}taken out`]),
    ...dropped.map((gone) =>
      baseline.checked
        ? `  ${gone} is gone, so its counts ${dryRun ? "would be" : "are"} taken out`
        : `  ${gone} is gone. \`${command} doctor --fix\` takes its counts out.`
    ),
    ...(skipped === 0
      ? []
      : [
          `  ${count(skipped)} more ${skipped === 1 ? "is" : "are"} no longer reported under rules Ropes cannot confirm ran. \`${command} rules baseline\` shows them.`,
        ]),
    ...baseline.notes.map((note) => `  ${note}`),
  ];
  return lines.length === 0 ? [] : [[`Record ${file}`, ...lines].join("\n")];
};

/** Text for a person: what was written, what is still wrong, and the tools. */
export const renderDoctor = (report: DoctorReport, command = "rope"): string =>
  [
    ...written(report),
    ...pathBlocks(report.result),
    ...(report.settings === undefined
      ? []
      : [
          renderSettings(report.settings),
          ...pathBlocks({ ...report.result, steps: report.settings.steps }),
        ]),
    ...(report.tools.length === 0
      ? []
      : [["Tools", ...report.tools.map(toolLine)].join("\n")]),
    ...idle(report),
    ...record(report, command),
    ...packs(report, command),
    `${verdict(report, command)} Exit code ${EXIT_CODE[doctorOutcome(report)]}.`,
  ].join("\n\n");

/** The whole report, and nothing else, so stdout stays machine-readable. */
export const renderDoctorJson = (report: DoctorReport): string =>
  JSON.stringify(report, null, 2);
