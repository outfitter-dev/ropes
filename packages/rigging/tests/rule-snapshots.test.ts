import { expect, test } from "bun:test";

import { inspectRules } from "../src/rules.ts";
import type { SourceFile } from "../src/types.ts";

const file = (path: string, content: string): SourceFile => ({ content, path });
const definition = file(
  "rules/no-log.yml",
  "id: no-log\nlanguage: typescript\nmessage: Use the logger.\nrule: {pattern: console.log($A)}"
);
const examples =
  "id: no-log\nvalid: ['logger.info(1)']\ninvalid: ['console.log(1)']";

for (const snapshotDir of ["__snapshots__", "generated/checks"]) {
  test(`ignores ${snapshotDir} snapshot documents as example evidence`, () => {
    const config = file(
      "sgconfig.yml",
      `ruleDirs: [rules]\ntestConfigs:\n  - testDir: cases\n${snapshotDir === "__snapshots__" ? "" : `    snapshotDir: ${snapshotDir}\n`}`
    );
    const result = inspectRules([
      config,
      definition,
      file(`cases/${snapshotDir}/no-log.yml`, examples),
    ]);
    expect(result.errors).toEqual([]);
    expect(result.findings.map(({ rule }) => rule)).toEqual([
      "rigging/rule-valid-case",
      "rigging/rule-invalid-case",
    ]);
    const withExamples = inspectRules([
      config,
      definition,
      file("cases/no-log.yml", examples),
      file(`cases/${snapshotDir}/no-log.yml`, "id: no-log\nsnapshots: {}"),
    ]);
    expect(withExamples.errors).toEqual([]);
    expect(withExamples.findings).toEqual([]);
  });
}

test("keeps the snapshot path relative to each nested test directory", () => {
  const result = inspectRules([
    file(
      "project/sgconfig.yml",
      "ruleDirs: [../rules]\ntestConfigs:\n  - testDir: checks\n    snapshotDir: ../recorded"
    ),
    definition,
    file("project/checks/no-log.yml", examples),
    file("project/recorded/no-log.yml", examples),
  ]);
  expect(result.errors).toEqual([]);
  expect(result.findings).toEqual([]);
});

test("preserves native errors when test files overlap a rule directory", () => {
  const result = inspectRules([
    file(
      "sgconfig.yml",
      "ruleDirs: [rules]\ntestConfigs: [{testDir: rules/cases}]"
    ),
    definition,
    file("rules/cases/no-log.yml", examples),
    file("rules/cases/__snapshots__/no-log.yml", "id: no-log\nsnapshots: {}"),
  ]);
  expect(result.errors.map(({ path }) => path)).toEqual([
    "rules/cases/no-log.yml",
    "rules/cases/__snapshots__/no-log.yml",
  ]);
});

test("does not treat the default snapshot name specially after a custom path", () => {
  const result = inspectRules([
    file(
      "sgconfig.yml",
      "ruleDirs: [rules]\ntestConfigs: [{testDir: cases, snapshotDir: generated}]"
    ),
    definition,
    file("cases/__snapshots__/no-log.yml", examples),
  ]);
  expect(result.errors).toEqual([]);
  expect(result.findings).toEqual([]);
});
