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

test("normalizes trailing slashes in rule, test and snapshot directories", () => {
  const result = inspectRules(
    [
      file(
        "sgconfig.yml",
        "ruleDirs: [./rules/]\ntestConfigs: [{testDir: ./cases/, snapshotDir: ./recorded/}]"
      ),
      definition,
      file("cases/no-log.yml", examples),
      file("cases/recorded/no-log.yml", "id: no-log\nsnapshots: {}"),
    ],
    [".", "rules/", "cases/"]
  );
  expect(result.errors).toEqual([]);
  expect(result.findings).toEqual([]);
  expect(result.inspected).toEqual(["rules/no-log.yml"]);
});

test("allows utility-only ast-grep configs with no ruleDirs", () => {
  const result = inspectRules(
    [file("sgconfig.yml", "utilDirs: [utils]")],
    ["."]
  );
  expect(result.errors).toEqual([]);
  expect(result.inspected).toEqual([]);
});

test("rejects missing and unsupported Ropes versions before local rules", () => {
  for (const marker of ["", "pilot = 99\n", 'pilot = "0"\n']) {
    const result = inspectRules(
      [file("ropes.toml", `${marker}[rules]\nlocal = ["rules"]`), definition],
      [".", "rules"]
    );
    expect(result.inspected).toEqual([]);
    expect(result.errors).toEqual([
      {
        message: "Ropes config needs the supported pilot = 0 version marker.",
        path: "ropes.toml",
      },
    ]);
  }
});

test("distinguishes missing explicit directories from existing empty directories", () => {
  const config = file(
    "sgconfig.yml",
    "ruleDirs: [rules]\ntestConfigs: [{testDir: cases}]"
  );
  const missing = inspectRules([config], ["."]);
  expect(missing.errors.map(({ message }) => message)).toEqual([
    "Configured directory rules is missing or could not be inspected.",
    "Configured directory cases is missing or could not be inspected.",
  ]);
  const empty = inspectRules([config], [".", "rules", "cases"]);
  expect(empty.errors).toEqual([]);
  expect(empty.findings).toEqual([]);
});

test("validates local rules directories while keeping optional case conventions optional", () => {
  const local = inspectRules(
    [file("ropes.toml", 'pilot = 0\n[rules]\nlocal = ["rules"]')],
    ["."]
  );
  expect(local.errors).toEqual([
    {
      message:
        "Configured directory rules is missing or could not be inspected.",
      path: "ropes.toml",
    },
  ]);
  const shipped = inspectRules(
    [
      file("packages/core/rules/config/pack.toml", 'name = "config"'),
      file("packages/core/rules/config/no-log.yml", definition.content),
    ],
    [
      ".",
      "packages",
      "packages/core",
      "packages/core/rules",
      "packages/core/rules/config",
    ]
  );
  expect(shipped.errors).toEqual([]);
  expect(shipped.findings).toHaveLength(2);
});
