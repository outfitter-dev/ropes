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

const running = new Set(["MD001", "MD007"]);
const delta = (rules: Record<string, unknown>, imported: Sections) =>
  ruleDelta({ file: "old.json", imported, known, rules, running, settings });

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

test("the rules that run here are the ones the engine lists", () => {
  const { differences, notes } = ruleDelta({
    file: "old.json",
    imported: {},
    known,
    rules: { MD001: true, MD007: true, MD013: false },
    running: new Set(["MD001", "MD013"]),
    settings: { global: { enable: ["MD001"], "extend-enable": ["MD013"] } },
  });
  expect(differences).toEqual([
    { kind: "state", replaced: "on", ropes: "off", rule: "MD007" },
    { kind: "state", replaced: "off", ropes: "on", rule: "MD013" },
  ]);
  expect(notes).toHaveLength(1);
  expect(notes[0]).toContain("every rule but the ones it names");
});

const all = (global: Record<string, unknown>, runs: string[]) =>
  ruleDelta({
    file: "old.json",
    imported: {},
    known,
    rules: { MD001: true },
    running: new Set(runs),
    settings: { global },
  });

test("a list of every rule is no rule, and is said in a note", () => {
  const none = all({ disable: ["all"] }, []);
  expect(none.differences).toEqual([
    { kind: "state", replaced: "on", ropes: "off", rule: "MD001" },
  ]);
  expect(none.notes).toHaveLength(1);
  const every = all({ enable: ["all"] }, ["MD001", "MD007"]);
  expect(every).toEqual({ differences: [], notes: [] });
});

test("a table whose `enabled` is false switches the rule off", () => {
  const off = { MD001: { enabled: false }, MD007: { enabled: false } };
  const { differences, notes } = delta(off, off);
  expect(notes).toEqual([]);
  expect(differences).toEqual([
    { kind: "state", replaced: "off", ropes: "on", rule: "MD001" },
    { kind: "state", replaced: "off", ropes: "on", rule: "MD007" },
    { kind: "state", replaced: "unstated", ropes: "off", rule: "MD013" },
    { kind: "state", replaced: "unstated", ropes: "off", rule: "MD033" },
    { kind: "state", replaced: "unstated", ropes: "off", rule: "MD041" },
  ]);
});

test("a rule named off beside `default: false` is still set beside", () => {
  const { differences } = delta(
    { MD001: false, MD013: false, default: false },
    { global: { enable: [] } }
  );
  expect(differences).toEqual([
    { kind: "state", replaced: "off", ropes: "on", rule: "MD001" },
  ]);
});

test("a rule switched off by its own table here is named", () => {
  const { differences } = ruleDelta({
    file: "old.json",
    imported: {},
    known,
    rules: {},
    running: new Set(["MD001"]),
    settings: { global: {} },
    switchedOff: ["ul-indent"],
  });
  expect(differences).toEqual([
    { kind: "state", replaced: "unstated", ropes: "off", rule: "MD007" },
  ]);
});

test("the line limit is the shared one unless the rule states another", () => {
  const standard = { MD013: { "line-length": 80 }, global: {} };
  const limit = (resolved: Sections) =>
    resolvedOver(standard, resolved).MD013?.["line-length"];
  expect(limit({ global: { "line-length": 120 } })).toBe(120);
  expect(
    limit({ MD013: { "line-length": 80 }, global: { "line-length": 120 } })
  ).toBe(120);
  expect(
    limit({ MD013: { "line-length": 100 }, global: { "line-length": 120 } })
  ).toBe(100);
  expect(limit({ global: {} })).toBe(80);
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
