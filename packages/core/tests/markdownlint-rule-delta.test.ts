import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { oldRules } from "../src/adapters/rumdl/migrate/markdownlint/compared-rules.ts";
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

test("a key that is no rule is a note", () => {
  const { notes } = delta({ "my-rule": true }, {});
  expect(notes).toEqual([
    "`my-rule` is not a rule the new linter has. It may be a custom rule or a tag.",
  ]);
});

const ready = Bun.which("rumdl") !== null;
const inRoot = async (
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-rd-")));
  try {
    await mkdir(path.join(root, ".git"));
    await Promise.all(
      Object.entries(files).map(([name, text]) =>
        Bun.write(path.join(root, name), text)
      )
    );
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};
/** A real-engine test. It says so when the engine is not there to run it. */
const withEngine = (
  name: string,
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
) => {
  test(name, async () => {
    if (!ready) {
      console.warn(`skipped: rumdl is not on PATH, so "${name}" did not run`);
      return;
    }
    await inRoot(files, body);
  });
};

withEngine(
  "the engine's own settings are set beside the old config",
  {
    ".markdownlint.json": JSON.stringify({
      MD007: { indent: 4 },
      MD009: { br_spaces: 2 },
      MD013: { line_length: 120 },
      "no-inline-html": false,
    }),
    ".rumdl.toml":
      '[global]\ndisable = ["MD013", "MD041"]\n\n[MD007]\nindent = 2\n',
  },
  async (root) => {
    expect(await oldRules(root)).toEqual({
      differences: [
        {
          kind: "option",
          option: "indent",
          replaced: 4,
          ropes: 2,
          rule: "MD007",
        },
        { kind: "state", replaced: "on", ropes: "off", rule: "MD013" },
        { kind: "state", replaced: "off", ropes: "on", rule: "MD033" },
        { kind: "state", replaced: "unstated", ropes: "off", rule: "MD041" },
      ],
      file: ".markdownlint.json",
      notes: [],
      ok: true,
      tool: "markdownlint",
    });
    expect(
      await Array.fromAsync(new Bun.Glob("**").scan({ cwd: root, dot: true }))
    ).toHaveLength(2);
  }
);

withEngine(
  "a config that is a script is not read",
  { ".markdownlint.cjs": "module.exports = { MD013: false };\n" },
  async (root) => {
    const answer = await oldRules(root);
    expect(answer).toMatchObject({ ok: false, tool: "markdownlint" });
  }
);

test("no old config is nothing to compare", async () => {
  await inRoot({ "a.md": "# A\n" }, async (root) => {
    expect(await oldRules(root)).toBeNull();
  });
});

test("an engine that does not answer leaves the rules uncompared", async () => {
  await inRoot({ ".markdownlint.json": "{}" }, async (root) => {
    const answer = await oldRules(root, "ropes-test-no-such-rumdl");
    expect(answer).toMatchObject({ ok: false });
  });
});
