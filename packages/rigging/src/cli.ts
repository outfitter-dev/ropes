#!/usr/bin/env bun
import { readSources } from "./files.ts";
import {
  buildAuditBrief,
  inspect,
  inspectFiles,
  renderAuditBriefMarkdown,
} from "./index.ts";
import {
  movingFixtureLimitations,
  renderMovingFixtures,
} from "./moving-fixture-report.ts";
import { inspectMovingFixtures } from "./moving-fixtures.ts";

const printable = (value: string) =>
  value.replaceAll(
    /[\p{Cc}\p{Cf}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`
  );
const printableMultiline = (value: string) =>
  value.replaceAll(
    /[^\P{Cc}\n\t]|\p{Cf}/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`
  );
const printLine = (value: string) => {
  console.log(printable(value));
};

const USAGE =
  "Usage: rigging [repository] [--json | --audit-brief | --audit-brief-md] [--moving-fixtures]";
const KNOWN_FLAGS = new Set([
  "--json",
  "--audit-brief",
  "--audit-brief-md",
  "--moving-fixtures",
]);

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(
    `${USAGE}\nInspect rule examples, suppression reasons, and tests that check source text.\nUse --json for inspection results. Use --audit-brief (JSON) or --audit-brief-md (Markdown) for leads to investigate.`
  );
} else {
  const paths = args.filter((arg) => !arg.startsWith("--"));
  const unknown = args.find(
    (arg) => arg.startsWith("--") && !KNOWN_FLAGS.has(arg)
  );
  const briefJson = args.includes("--audit-brief");
  const briefMd = args.includes("--audit-brief-md");
  const movingFixtures = args.includes("--moving-fixtures");
  if (
    unknown !== undefined ||
    (movingFixtures && !briefJson && !briefMd) ||
    paths.length > 1 ||
    (briefJson && briefMd) ||
    (args.includes("--json") && (briefJson || briefMd))
  ) {
    console.error(USAGE);
    process.exitCode = 2;
  } else if (briefJson || briefMd) {
    const target = paths[0] ?? process.cwd();
    const sources = await readSources(target);
    if (sources.errors.length > 0) {
      for (const error of sources.errors) {
        console.error(printable(`${error.path}: ${error.message}`));
      }
      process.exitCode = 2;
    } else {
      const report = await inspectFiles(
        target,
        sources.files.map((file) => file.path)
      );
      const base = buildAuditBrief(report.root, report.findings);
      const moving = movingFixtures
        ? inspectMovingFixtures(sources.files)
        : undefined;
      const brief =
        moving === undefined
          ? base
          : { ...base, movingFixtureLimitations, movingFixtures: moving };
      console.log(
        briefJson
          ? JSON.stringify(brief, null, 2)
          : printableMultiline(
              (
                renderAuditBriefMarkdown(brief) +
                (moving === undefined ? "" : renderMovingFixtures(moving))
              ).trimEnd()
            )
      );
      process.exitCode = report.outcome === "incomplete" ? 2 : 0;
    }
  } else {
    const report = await inspect(paths[0] ?? process.cwd());
    if (args.includes("--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      for (const finding of report.findings) {
        printLine(
          `${finding.path}:${finding.line}:${finding.column} ${finding.rule} ${finding.message}`
        );
      }
      for (const error of report.errors) {
        console.error(printable(`${error.path}: ${error.message}`));
      }
      const count = report.findings.length;
      const found = `${count} ${count === 1 ? "finding" : "findings"}`;
      const ending =
        report.outcome === "incomplete" ? `${found}; incomplete` : found;
      printLine(
        `${report.coverage.rules.length} rule files and ${report.coverage.suppressions.length} source files inspected; ${ending}.`
      );
      if (report.coverage.javascriptRules.length > 0) {
        printLine(
          `${report.coverage.javascriptRules.length} supported JavaScript rule registrations discovered.`
        );
      }
      for (const rule of report.coverage.javascriptRules) {
        const suite = rule.examples.filter(
          (example) => example.kind === "suite" && example.present
        ).length;
        const failing = rule.examples.filter(
          (example) => example.kind === "rule" && example.present
        ).length;
        printLine(
          `${rule.id}: diagnostic ${rule.diagnosticStatus}; ${suite} passing suite declarations, ${failing} failing rule declarations.`
        );
        for (const declaration of rule.ruleTester) {
          for (const expectation of declaration.messageIds) {
            printLine(
              `  Expected message ID ${JSON.stringify(expectation.id)}: ${expectation.status}.`
            );
          }
          printLine(
            `  RuleTester ${declaration.location.path}:${declaration.location.line}: ${declaration.valid.cases.length} valid cases (${declaration.valid.status}), ${declaration.invalid.cases.length} invalid cases (${declaration.invalid.status}).`
          );
        }
        for (const limitation of rule.limitations) {
          printLine(`  ${limitation}`);
        }
      }
      for (const limitation of report.coverage.limitations) {
        printLine(limitation);
      }
    }
    const exits = { clean: 0, findings: 1, incomplete: 2 };
    process.exitCode = exits[report.outcome];
  }
}
