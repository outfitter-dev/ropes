import { expect, test } from "bun:test";

import { readReport } from "../src/adapters/skillset-lint/report.ts";
import { BETA, envelope, finding } from "./skillset-lint-fixture.ts";

const read = (document: unknown, exitCode = 0) =>
  readReport({
    exitCode,
    stderr: "",
    stdout: typeof document === "string" ? document : JSON.stringify(document),
  });

const clean = envelope();
const report = (changes: object) => ({
  ...clean,
  data: { ...clean.data, ...changes },
});
const counted = (changes: object) =>
  report({ summary: { ...clean.data.summary, ...changes } });
const found = (changes: object) =>
  report({
    findings: [{ ...finding("warning", BETA), ...changes }],
    summary: { ...clean.data.summary, warnings: 1 },
  });
const covered = (changes: object) =>
  report({
    coverage: [
      { ruleId: "skill/a", skipped: [], state: "ran" },
      { ruleId: "skill/b", skipped: [], state: "disabled", ...changes },
    ],
  });
const failed = finding("error", BETA);
const error = { code: "x", message: "x", severity: "error" };

test("a report with keys this version does not know is still read", () => {
  expect(read({ ...report({ later: 1 }), later: 1 })).toEqual({
    findings: [],
    ok: true,
  });
});

test.each<[string, unknown, string]>([
  ["no output", "", "not one JSON document"],
  ["cut output", JSON.stringify(clean).slice(0, 90), "not one JSON document"],
  ["a note before", `note\n${JSON.stringify(clean)}`, "not one JSON document"],
  ["null", "null", "its result cannot be read"],
  ["another command", { ...clean, command: "build" }, "command"],
  ["a later envelope", { ...clean, schemaVersion: "v2" }, "schemaVersion"],
  ["another exit code", { ...clean, exitCode: 1 }, "another exit code"],
  ["not ok", { ...clean, ok: false }, "another exit code"],
  ["no diagnostics", { ...clean, diagnostics: undefined }, "diagnostics"],
  ["no report", { ...clean, data: {} }, "there is no lint report"],
  ["null for a report", { ...clean, data: null }, "there is no lint report"],
  ["a later report", report({ schema: "skillset.lint.report@2" }), "schema"],
  ["an unknown status", report({ status: "skipped" }), "status"],
  ["no findings", report({ findings: undefined }), "findings"],
  ["no unmapped list", report({ unrecognized: undefined }), "unrecognized"],
  ["no coverage", report({ coverage: undefined }), "coverage"],
  ["no summary", report({ summary: undefined }), "summary"],
  ["an unknown state", covered({ state: "timed-out" }), "coverage.1.state"],
  ["a skip without a reason", covered({ skipped: [{ unit: "x" }] }), "reason"],
  ["an unknown severity", found({ severity: "fatal" }), "severity"],
  ["a finding without a rule", found({ ruleId: undefined }), "ruleId"],
  ["a run on changes only", report({ selection: {} }), "selection"],
  ["an uncounted error", report({ findings: [failed] }), "findings disagree"],
  ["an unlisted error", counted({ errors: 1 }), "findings disagree"],
  ["an unlisted warning", counted({ warnings: 1 }), "findings disagree"],
  ["an uncounted rule", counted({ rulesRun: 2 }), "coverage disagree"],
  ["a counted failure", counted({ rulesIncomplete: 1 }), "coverage disagree"],
  [
    "a pass with an error",
    report({
      findings: [failed],
      summary: { ...clean.data.summary, errors: 1 },
    }),
    "passed, with 1 errors",
  ],
  [
    "a pass with an unfinished rule",
    report({
      coverage: [
        { ruleId: "skill/a", skipped: [], state: "ran" },
        { ruleId: "skill/b", skipped: [], state: "incomplete" },
      ],
      summary: { ...clean.data.summary, rulesIncomplete: 1 },
    }),
    "passed, with 1 unfinished",
  ],
  [
    "a pass in which no rule ran",
    report({ coverage: [], summary: { ...clean.data.summary, rulesRun: 0 } }),
    "no rule ran",
  ],
  ["an error diagnostic", { ...clean, diagnostics: [error] }, "say otherwise"],
])("%s is never a pass", (_name, document, reason) => {
  const run = read(document);
  expect(run.ok ? "" : run.reason).toStartWith("skillset exited 0: ");
  expect(run.ok ? "" : run.reason).toContain(reason);
});

test("a block without an error is as doubtful as a pass with one", () => {
  expect(read(envelope("blocked"), 1)).toMatchObject({ ok: false });
});

test("a version without lint says so in its own words", () => {
  // What 0.31.0 prints for `check --only lint --json`.
  const old = {
    ...clean,
    data: {},
    diagnostics: [{ ...error, message: "skillset: expected --only outputs" }],
    exitCode: 2,
    ok: false,
  };
  expect(read(old, 2)).toEqual({
    ok: false,
    reason: "skillset exited 2: skillset: expected --only outputs",
  });
});

test("what the tool wrote to stderr explains a run without output", () => {
  const run = readReport({
    exitCode: 1,
    stderr: "out of memory\nstack",
    stdout: "",
  });
  expect(run.ok ? "" : run.reason).toEndWith(": out of memory");
});
