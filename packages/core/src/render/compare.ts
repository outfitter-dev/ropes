import type {
  CompareReport,
  CompareVerdict,
  ComparedFindings,
  ComparedRules,
  ComparedTool,
  Occurrence,
  RuleDifference,
  ToolOnly,
} from "../contracts/compare.ts";
import { allowedLines } from "./compare-code.ts";

/** How many paths of one list a person is shown. `--json` has them all. */
const SHOWN = 20;

const files = (count: number): string =>
  count === 1 ? "1 file" : `${count} files`;

const setting = ({ source }: ToolOnly, fallback: string): string =>
  source?.kind === "file"
    ? `\`${source.key}\` in ${source.file}`
    : `the default \`${fallback}\``;

const why = (entry: ToolOnly): string => {
  switch (entry.why) {
    case "excluded": {
      return `${setting(entry, "exclude")} leaves it out`;
    }
    case "not-included": {
      return `${setting(entry, "include")} does not cover it`;
    }
    case "generated": {
      return `${setting(entry, "linguist-generated")} marks it as generated`;
    }
    case "off": {
      return entry.source?.kind === "file"
        ? `the check is off: ${setting(entry, "enabled")}`
        : "the check is off";
    }
    case "delegated": {
      return `${setting(entry, "delegates")} hands it to another tool`;
    }
    case "no-step": {
      return "Ropes plans it without this check";
    }
    case "unseen": {
      return "Ropes does not find it, as with a file version control ignores";
    }
    default: {
      return entry.why satisfies never;
    }
  }
};

const listed = (lines: readonly string[]): string[] => [
  ...lines.slice(0, SHOWN).map((line) => `    ${line}`),
  ...(lines.length > SHOWN
    ? [`    and ${lines.length - SHOWN} more. Run with --json for all of them.`]
    : []),
];

/** A check that reads several compiler projects has a row for each. */
const of = (
  name: string,
  { project }: { readonly project?: string | undefined }
): string => (project === undefined ? name : `${name} for ${project}`);

/** Two checks can drive one tool, so the check is named beside it. */
const label = (row: ComparedTool): string =>
  of(row.adapter === row.tool ? row.tool : `${row.tool} (${row.adapter})`, row);

const one = (tool: ComparedTool): string[] => {
  if (tool.status === "incomplete") {
    return [
      `${label(tool)}: not compared, because its own file list could not be read: ${tool.reason ?? "no reason given"}.`,
    ];
  }
  if (tool.status === "same") {
    return [
      `${label(tool)}: Ropes and ${tool.tool} on its own check the same ${files(tool.both)}.`,
    ];
  }
  return [
    `${label(tool)}: ${files(tool.both)} checked both ways.`,
    ...(tool.toolOnly.length === 0
      ? []
      : [
          `  ${files(tool.toolOnly.length)} only ${tool.tool} checks on its own:`,
          ...listed(
            tool.toolOnly.map((entry) => `${entry.path}  (${why(entry)})`)
          ),
        ]),
    ...(tool.ropesOnly.length === 0
      ? []
      : [
          `  ${files(tool.ropesOnly.length)} only Ropes hands to ${tool.tool}:`,
          ...listed(tool.ropesOnly),
        ]),
  ];
};

const count = (number: number): string =>
  number === 1 ? "1 finding" : `${number} findings`;

const at = ({ line, path, rule }: Occurrence): string =>
  `${path}:${line}  ${rule}`;

const findingsOf = (entry: ComparedFindings): string[] => {
  const { replaces, tool } = entry;
  if (entry.status === "incomplete") {
    return [
      `${of(tool, entry)} beside ${replaces}: findings not compared: ${entry.reason ?? "no reason given"}.`,
    ];
  }
  if (entry.status === "same") {
    return [
      `${of(tool, entry)} beside ${replaces}: the same ${count(entry.both)} on ${files(entry.files)}.`,
    ];
  }
  return [
    `${of(tool, entry)} beside ${replaces}: ${count(entry.both)} from both on ${files(entry.files)}.`,
    ...(entry.replacedOnly.length === 0
      ? []
      : [
          `  ${count(entry.replacedOnly.length)} only ${replaces} reports:`,
          ...listed(entry.replacedOnly.map(at)),
        ]),
    ...(entry.ropesOnly.length === 0
      ? []
      : [
          `  ${count(entry.ropesOnly.length)} only ${tool} reports:`,
          ...listed(entry.ropesOnly.map(at)),
        ]),
  ];
};

const shown = (value: unknown): string =>
  value === undefined ? "not set" : JSON.stringify(value);

const differenceOf = (
  entry: RuleDifference,
  { file, replaces, tool }: ComparedRules
): string => {
  if (entry.kind === "option") {
    return `${entry.rule}  \`${entry.option}\` is ${shown(entry.replaced)} for ${replaces} and ${shown(entry.ropes)} for ${tool}`;
  }
  if (entry.replaced === "unstated") {
    return `${entry.rule}  off for ${tool}, and ${file ?? "the old config"} does not name it, so ${replaces} runs it if it has the rule`;
  }
  return `${entry.rule}  ${entry.replaced} for ${replaces}, ${entry.ropes} for ${tool}`;
};

const rulesOf = (entry: ComparedRules): string[] => {
  const { differences, notes, replaces, tool } = entry;
  const from =
    entry.file === undefined ? replaces : `${replaces} (${entry.file})`;
  if (entry.status === "incomplete") {
    return [
      `${of(tool, entry)} beside ${replaces}: rules not compared: ${entry.reason ?? "no reason given"}.`,
    ];
  }
  if (entry.status === "same") {
    return [
      `${of(tool, entry)} beside ${from}: every rule the old config sets is set the same way.`,
    ];
  }
  const total =
    differences.length === 1
      ? "1 rule setting differs"
      : `${differences.length} rule settings differ`;
  return [
    differences.length === 0
      ? `${of(tool, entry)} beside ${from}: no rule setting differs, and part of the old config could not be set beside a rule.`
      : `${of(tool, entry)} beside ${from}: ${total}. This explains findings, and does not fail the comparison.`,
    ...listed(differences.map((each) => differenceOf(each, entry))),
    ...(notes.length === 0
      ? []
      : ["  Not set beside a rule:", ...listed(notes)]),
  ];
};

/** One line for each reason, naming every tool it holds for once. */
const unlisted = ({ notCompared }: CompareReport): string[] => {
  const reasons = [...new Set(notCompared.map(({ reason }) => reason))];
  return reasons.map((reason) => {
    const tools = notCompared
      .filter((entry) => entry.reason === reason)
      .map((entry) => of(entry.tool, entry));
    return `Not compared, because ${reason}: ${[...new Set(tools)].join(", ")}.`;
  });
};

const VERDICTS: Readonly<Record<CompareVerdict, string>> = {
  incomplete:
    "Verdict: incomplete. Part of the comparison could not be made, so it says nothing about readiness yet.",
  "not-ready":
    "Verdict: not ready. A tool checks a file on its own, or a replaced tool reports a finding, that Ropes does not.",
  "nothing-compared":
    "Verdict: nothing compared. No tool was set beside the plan, so this says nothing about readiness.",
  ready:
    "Verdict: ready. Ropes checks the same files, and no replaced tool reports a finding Ropes does not.",
  "ready-with-additions":
    "Verdict: ready with additions. Ropes checks or reports more than the tools do on their own, and loses nothing they cover.",
};

/** A ready verdict speaks for the tools that were compared, and says so. */
const verdictLine = ({ notCompared, verdict }: CompareReport): string =>
  notCompared.length > 0 && verdict.startsWith("ready")
    ? `${VERDICTS[verdict]} This covers the compared tools only.`
    : VERDICTS[verdict];

export const renderCompare = (report: CompareReport): string => {
  const lines = [
    ...report.compared.flatMap(one),
    ...report.findings.flatMap(findingsOf),
    ...report.rules.flatMap(rulesOf),
    ...unlisted(report),
    ...(report.adoption?.map(
      ({ name, status, reason }) =>
        `Adoption gate ${name}: ${status}. ${reason}`
    ) ?? []),
  ];
  const allowed = allowedLines(report);
  const adoption: string[] = [];
  if (report.adoption !== undefined) {
    if (report.adoption.some(({ status }) => status === "unconfirmed")) {
      adoption.push(
        "Adoption incomplete. Required gate coverage remains unconfirmed."
      );
    } else if (report.adoption.some(({ status }) => status === "gap")) {
      adoption.push("Adoption blocked. Existing gate coverage has gaps.");
    } else {
      adoption.push(
        "Named adoption gates accounted for. Retained gates still run separately."
      );
    }
  }
  return lines.length === 0
    ? [
        "Nothing to compare: no check that is on has a tool that lists its own files, and no replaced tool is still set up.",
        ...allowed,
      ].join("\n")
    : [
        ...lines,
        ...(allowed.length === 0 ? [] : ["", ...allowed]),
        "",
        verdictLine(report),
        ...adoption,
      ].join("\n");
};
