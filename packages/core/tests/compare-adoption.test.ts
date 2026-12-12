import { expect, test } from "bun:test";

import { adoptionGates } from "../src/commands/compare-adoption.ts";
import { compareExitCode } from "../src/commands/compare-verdict.ts";
import type { CompareReport } from "../src/contracts/compare.ts";

const base: CompareReport = {
  compared: [],
  findings: [],
  notCompared: [],
  rules: [],
  schemaVersion: 8,
  verdict: "ready",
};
const request = { cwd: ".", paths: [], requireAdapters: ["lint"] };
const match = {
  adapter: "lint",
  both: 1,
  ropesOnly: [],
  status: "same",
  tool: "lint",
  toolOnly: [],
} satisfies CompareReport["compared"][number];

const report = (evidence: CompareReport): CompareReport => ({
  ...evidence,
  adoption: adoptionGates(request, evidence) ?? [],
});

test("an omitted or empty gate never qualifies an adoption", () => {
  expect(compareExitCode(report(base))).toBe(2);
  expect(
    compareExitCode(report({ ...base, compared: [{ ...match, both: 0 }] }))
  ).toBe(2);
});

test("nonempty independent coverage qualifies while losses block", () => {
  expect(compareExitCode(report({ ...base, compared: [match] }))).toBe(0);
  const gap = {
    ...match,
    toolOnly: [{ path: "missing.ts", why: "off" }],
  } satisfies CompareReport["compared"][number];
  expect(compareExitCode(report({ ...base, compared: [gap] }))).toBe(1);
});

test("an incomplete replaced-engine comparison wins over matching files", () => {
  const findings = [
    {
      adapter: "lint",
      both: 0,
      files: 1,
      replacedOnly: [],
      replaces: "old",
      ropesOnly: [],
      status: "incomplete",
      tool: "lint",
    },
  ] satisfies CompareReport["findings"];
  expect(
    compareExitCode(report({ ...base, compared: [match], findings }))
  ).toBe(2);
});

test("retained external gates record caller intent without claiming coverage", () => {
  expect(
    adoptionGates({ cwd: ".", keepGates: ["tests"], paths: [] }, base)
  ).toEqual([
    {
      name: "tests",
      reason: "Caller retains this gate outside Ropes.",
      status: "retained",
    },
  ]);
  expect(adoptionGates({ cwd: ".", paths: [] }, base)).toBeUndefined();
  expect(compareExitCode(base)).toBe(0);
});
