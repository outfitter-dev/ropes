import type { RulesBaselineReport } from "../contracts/rules-report.ts";

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** What `rope rules baseline` prints for a person. */
export const renderBaseline = (report: RulesBaselineReport): string => {
  const { accepted, diff, dropped, file, lowered, pending, written } = report;
  const holds = `${file} ${written || diff === "" ? "holds" : "would hold"} ${plural(report.recorded.findings, "finding", "findings")} in ${plural(report.recorded.files, "file", "files")}.`;
  const changes = [
    ...(accepted === 0
      ? []
      : [`  ${plural(accepted, "finding", "findings")} added`]),
    ...(lowered === 0
      ? []
      : [
          `  ${plural(lowered, "finding", "findings")} no longer reported, taken out${report.unconfirmed === 0 ? "" : ` (${report.unconfirmed} under rules Ropes cannot confirm ran)`}`,
        ]),
    ...dropped.map((gone) => `  ${gone} is gone, so its counts are taken out`),
  ];
  const beyond =
    pending.length === 0
      ? []
      : [
          [
            "Not recorded, so these block:",
            ...pending.map(
              (one) =>
                `  ${one.path}: ${one.found} of ${one.rule}, and the record allows ${one.recorded}`
            ),
            "Fix the findings or use `--accept-new` for those a count can cover. A count cannot raise a numeric ceiling.",
          ].join("\n"),
        ];
  if (diff === "" && report.incomplete && report.recorded.files === 0) {
    return [...beyond, ...report.notes].join("\n\n");
  }
  if (diff === "") {
    return [`${holds} Nothing changes.`, ...beyond, ...report.notes].join(
      "\n\n"
    );
  }
  return [
    holds,
    ...(changes.length === 0
      ? []
      : [[written ? "Recorded:" : "Would record:", ...changes].join("\n")]),
    ...(written ? [] : [diff.trimEnd()]),
    ...beyond,
    ...report.notes,
    ...(written
      ? []
      : [
          "Nothing was written. Run the same command with `--yes` to write it.",
        ]),
  ].join("\n\n");
};
