import { expect, test } from "bun:test";

import { inspectRules } from "../src/rules.ts";
import type { SourceFile } from "../src/types.ts";

const file = (path: string, content: string): SourceFile => ({ content, path });
const config = file(
  "sgconfig.yml",
  "ruleDirs: [rules]\ntestConfigs:\n  - testDir: cases\n"
);
const ruleText = (id = "no-log", message = "Use the logger.") =>
  `id: ${id}\nlanguage: typescript\nmessage: ${JSON.stringify(message)}\nrule:\n  pattern: console.log($A)\n`;
const cases = (id = "no-log") =>
  `id: ${id}\nvalid: ["logger.info('x')"]\ninvalid: ["console.log('x')"]\n`;

test("joins a rule to cases by id and reports missing evidence and message", () => {
  const good = [
    config,
    file("rules/no-log.yml", ruleText()),
    file("cases/another-name.yaml", cases()),
  ];
  expect(inspectRules(good)).toEqual({
    errors: [],
    findings: [],
    inspected: ["rules/no-log.yml"],
  });
  const bad = inspectRules([
    config,
    file("rules/no-log.yml", ruleText("no-log", " ")),
    file("cases/no-log.yml", "id: no-log\nvalid: []\ninvalid: []"),
  ]);
  expect(bad.findings.map(({ rule }) => rule)).toEqual([
    "rigging/rule-message",
    "rigging/rule-valid-case",
    "rigging/rule-invalid-case",
  ]);
});

test("reports both missing case kinds when no test directory is declared", () => {
  const result = inspectRules([
    file("sgconfig.yml", "ruleDirs: [rules]"),
    file("rules/no-log.yml", ruleText()),
  ]);
  expect(result.errors).toEqual([]);
  expect(result.findings.map(({ rule }) => rule)).toEqual([
    "rigging/rule-valid-case",
    "rigging/rule-invalid-case",
  ]);
});

test("resolves nested configs and supports multiple YAML documents", () => {
  const result = inspectRules([
    file(
      ".ast-grep/sgconfig.yaml",
      "ruleDirs: [rules]\ntestConfigs: [{testDir: cases}]"
    ),
    file(
      ".ast-grep/rules/check.yml",
      `${ruleText()}---\n${ruleText("no-debug")}`
    ),
    file(".ast-grep/cases/test.yml", `${cases()}---\n${cases("no-debug")}`),
    file("elsewhere/anything.yml", "malformed: ["),
  ]);
  expect(result.errors).toEqual([]);
  expect(result.findings).toEqual([]);
  expect(result.inspected).toEqual([".ast-grep/rules/check.yml"]);
});

test("recognizes shipped Ropes packs and their existing cases convention", () => {
  const result = inspectRules([
    file("packages/core/rules/config/pack.toml", 'name = "config"'),
    file("packages/core/rules/config/no-log.yml", ruleText()),
    file("packages/core/tests/rules/config/no-log.yml", cases()),
  ]);
  expect(result.errors).toEqual([]);
  expect(result.findings).toEqual([]);
});

test("discovers local rules declared in Ropes policy", () => {
  const result = inspectRules([
    file("packages/app/ropes.toml", 'pilot = 0\n[rules]\nlocal = ["rules"]'),
    file("packages/app/rules/no-log.yaml", ruleText()),
  ]);
  expect(result.inspected).toEqual(["packages/app/rules/no-log.yaml"]);
  expect(result.findings).toHaveLength(2);
});

test("fails closed for malformed YAML and escaping config directories", () => {
  const result = inspectRules([config, file("rules/broken.yml", "id: [")]);
  expect(result.errors).toEqual([
    { message: "Cannot parse YAML.", path: "rules/broken.yml" },
  ]);
  const escaped = inspectRules([
    file("sgconfig.yml", "ruleDirs: [../outside, /absolute, 'C:\\rules']"),
  ]);
  expect(escaped.errors).toHaveLength(3);
  expect(escaped.inspected).toEqual([]);
});

test("refuses ambiguous rule ids and aggregates examples from several cases files", () => {
  const duplicateRule = inspectRules([
    config,
    file("rules/a.yml", ruleText()),
    file("rules/b.yml", ruleText()),
  ]);
  expect(duplicateRule.errors).toHaveLength(2);
  const duplicateCases = inspectRules([
    config,
    file("rules/a.yml", ruleText()),
    file("cases/a.yml", cases()),
    file("cases/b.yml", cases()),
  ]);
  expect(duplicateCases.errors).toEqual([]);
  expect(duplicateCases.findings).toEqual([]);
});

test("keeps independent nested configurations and rule ids separate", () => {
  const result = inspectRules(
    ["a", "b"].flatMap((root) => [
      file(
        `${root}/sgconfig.yml`,
        "ruleDirs: [rules]\ntestConfigs: [{testDir: cases}]"
      ),
      file(`${root}/rules/no-log.yml`, ruleText()),
      file(`${root}/cases/no-log.yml`, cases()),
    ])
  );
  expect(result.errors).toEqual([]);
  expect(result.findings).toEqual([]);
});

// An empty program can be an intentional positive example.
test("accepts empty source as an authored valid example", () => {
  const result = inspectRules([
    config,
    file("rules/a.yml", ruleText()),
    file("cases/a.yml", "id: no-log\nvalid: ['']\ninvalid: ['console.log(1)']"),
  ]);
  expect(result.findings).toEqual([]);
});
