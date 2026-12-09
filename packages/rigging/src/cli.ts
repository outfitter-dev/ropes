#!/usr/bin/env bun
import { inspect } from "./index.ts";

const printable = (value: string) =>
  value.replaceAll(
    /[\p{Cc}\p{Cf}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`
  );
const printLine = (value: string) => {
  console.log(printable(value));
};

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(
    "Usage: rigging [repository] [--json]\nInspect ast-grep rules, oxlint consumer declarations, and native suppression reasons."
  );
} else {
  const paths = args.filter((arg) => !arg.startsWith("--"));
  const unknown = args.find((arg) => arg.startsWith("--") && arg !== "--json");
  if (unknown !== undefined || paths.length > 1) {
    console.error("Usage: rigging [repository] [--json]");
    process.exitCode = 2;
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
