import { expect, test } from "bun:test";

import {
  resolvedOver,
  ruleDelta,
} from "../src/adapters/rumdl/migrate/markdownlint/rule-delta.ts";
import type { Sections } from "../src/adapters/rumdl/migrate/markdownlint/translate.ts";

const known = [
  { aliases: [], code: "MD001", name: "heading-increment" },
  { aliases: [], code: "MD007", name: "ul-indent" },
  { aliases: [], code: "MD013", name: "line-length" },
  { aliases: [], code: "MD033", name: "no-inline-html" },
  { aliases: [], code: "MD041", name: "first-line-heading" },
];

const settings = resolvedOver(
  {
    MD007: { indent: 2, "start-indented": false },
    MD013: { "line-length": 80 },
    global: { disable: [], enable: [] },
  },
  {
    MD007: { indent: 3 },
    global: {
      disable: ["MD013", "MD033", "MD041"],
      enable: [],
      "extend-disable": [],
    },
  }
);

const delta = (rules: Record<string, unknown>, imported: Sections) =>
  ruleDelta({ file: "old.json", imported, known, rules, settings });

test("what the repository states sits over the engine's defaults", () => {
  expect(settings.MD007).toEqual({ indent: 3, "start-indented": false });
  expect(settings.global?.disable).toEqual(["MD013", "MD033", "MD041"]);
});

test("a rule only one side runs is named once, without its options", () => {
  const { differences, notes } = delta(
    { MD001: false, MD013: { line_length: 120 }, "no-inline-html": false },
    {
      MD013: { "line-length": 120 },
      global: { disable: ["MD001", "no-inline-html"] },
    }
  );
  expect(notes).toEqual([]);
  expect(differences).toEqual([
    { kind: "state", replaced: "off", ropes: "on", rule: "MD001" },
    { kind: "state", replaced: "on", ropes: "off", rule: "MD013" },
    { kind: "state", replaced: "unstated", ropes: "off", rule: "MD041" },
  ]);
});

test("an option is compared with what is resolved, default or stated", () => {
  const { differences } = delta(
    { MD007: { indent: 4, start_indented: false }, MD033: false, MD041: false },
    {
      MD007: { indent: 4, "start-indented": false },
      global: { disable: ["MD033", "MD041"] },
    }
  );
  expect(differences).toEqual([
    { kind: "option", option: "indent", replaced: 4, ropes: 3, rule: "MD007" },
    { kind: "state", replaced: "unstated", ropes: "off", rule: "MD013" },
  ]);
});

test("a config that names the only rules to run says so in a note", () => {
  const { differences, notes } = delta(
    { MD013: true, default: false },
    { global: { enable: ["MD013"] } }
  );
  expect(differences).toEqual([
    { kind: "state", replaced: "on", ropes: "off", rule: "MD013" },
  ]);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("`default` is false in old.json");
});

test("an `enable` list here leaves the rules it does not name off", () => {
  const { differences } = ruleDelta({
    file: "old.json",
    imported: {},
    known,
    rules: { MD001: true, MD007: true },
    settings: { global: { enable: ["MD001"], "extend-enable": [] } },
  });
  expect(differences).toEqual([
    { kind: "state", replaced: "on", ropes: "off", rule: "MD007" },
  ]);
});

test("a rule the engine ships switched off runs only when asked for", () => {
  const shipped = { MD060: { enabled: false, style: "any" } };
  const names = [
    ...known,
    { aliases: [], code: "MD060", name: "table-format" },
  ];
  const ask = (global: Record<string, unknown>) =>
    ruleDelta({
      file: "old.json",
      imported: { MD060: { style: "aligned" } },
      known: names,
      rules: { MD060: { style: "aligned" } },
      settings: resolvedOver(shipped, { global }),
    }).differences;
  expect(ask({})).toEqual([
    { kind: "state", replaced: "on", ropes: "off", rule: "MD060" },
  ]);
  expect(ask({ "extend-enable": ["MD060"] })).toEqual([
    {
      kind: "option",
      option: "style",
      replaced: "aligned",
      ropes: "any",
      rule: "MD060",
    },
  ]);
});

test("an `enable` list of every rule switches nothing off", () => {
  const { differences, notes } = ruleDelta({
    file: "old.json",
    imported: {},
    known,
    rules: { MD001: true },
    settings: { global: { enable: ["all"] } },
  });
  expect(differences).toEqual([]);
  expect(notes).toEqual([]);
});

test("an `enable` list here is named, since unnamed rules are not listed", () => {
  const { differences, notes } = ruleDelta({
    file: "old.json",
    imported: {},
    known,
    rules: {},
    settings: { global: { enable: ["line-length"] } },
  });
  expect(differences).toEqual([]);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("`enable` list");
});

test("a rule switched off under its name matches its ID here", () => {
  const { differences } = delta(
    { MD041: false, "line-length": false, "no-inline-html": false },
    { global: { disable: ["line-length", "no-inline-html", "MD041"] } }
  );
  expect(differences).toEqual([]);
});

test("a key that is no rule is a note", () => {
  const { notes } = delta({ "my-rule": true }, {});
  expect(notes).toEqual([
    "`my-rule` is not a rule the new linter has. It may be a custom rule or a tag.",
  ]);
});
