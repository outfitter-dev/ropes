import { expect, test } from "bun:test";

import { parseConfigTable } from "../src/config/parse.ts";

const ORIGIN = { file: "ropes.toml", prefix: "" };

const parse = (table: unknown) =>
  parseConfigTable(
    typeof table === "string" ? Bun.TOML.parse(`pilot = 0\n${table}`) : table,
    ORIGIN
  );

test("named compare code records exact optional config and extension files", () => {
  const parsed = parse(`
[compare.allow-code.reviewed-docs.markdownlint]
config = [".markdownlint.cjs"]
extensions = ["rules/no-todo.cjs"]

[compare.allow-code.config-only.eslint]
config = ["eslint.config.mjs"]

[compare.allow-code.extensions-only.rumdl]
extensions = ["rules/frontmatter.cjs"]
`);
  expect(parsed).toMatchObject({
    ok: true,
    value: {
      compare: {
        "allow-code": {
          "config-only": {
            eslint: { config: ["eslint.config.mjs"] },
          },
          "extensions-only": {
            rumdl: { extensions: ["rules/frontmatter.cjs"] },
          },
          "reviewed-docs": {
            markdownlint: {
              config: [".markdownlint.cjs"],
              extensions: ["rules/no-todo.cjs"],
            },
          },
        },
      },
    },
  });
});

test("named compare code requires a nonempty grant and one nonempty file list per tool", () => {
  for (const compare of [
    { "allow-code": {} },
    { "allow-code": { docs: {} } },
    { "allow-code": { docs: { markdownlint: {} } } },
    { "allow-code": { docs: { markdownlint: { config: [] } } } },
    { "allow-code": { docs: { markdownlint: { extensions: [] } } } },
    {
      "allow-code": {
        docs: { markdownlint: { config: [], extensions: [] } },
      },
    },
  ]) {
    expect(parse({ compare, pilot: 0 }).ok).toBe(false);
  }
});

test("named compare code accepts only portable exact root-relative files", () => {
  const invalid = [
    "",
    "/rules/no-todo.cjs",
    "C:/rules/no-todo.cjs",
    "rules:no-todo.cjs",
    "rules\\no-todo.cjs",
    "rules\nno-todo.cjs",
    "rules//no-todo.cjs",
    "rules/no-todo.cjs/",
    "./rules/no-todo.cjs",
    "rules/./no-todo.cjs",
    "../rules/no-todo.cjs",
    "rules/../no-todo.cjs",
    "rules/*.cjs",
    "rules/no-?.cjs",
    "rules/{no,yes}.cjs",
    "rules/[ab].cjs",
  ];
  for (const file of invalid) {
    const parsed = parse({
      compare: {
        "allow-code": { docs: { markdownlint: { extensions: [file] } } },
      },
      pilot: 0,
    });
    expect(parsed.ok).toBe(false);
  }
});

test("named compare code reserves leaf keys and constrains grant and tool names", () => {
  for (const [grant, tool] of [
    ["", "markdownlint"],
    ["Reviewed", "markdownlint"],
    ["reviewed_docs", "markdownlint"],
    ["-reviewed", "markdownlint"],
    ["config", "markdownlint"],
    ["extensions", "markdownlint"],
    ["docs", ""],
    ["docs", "Markdownlint"],
    ["docs", "markdown_lint"],
    ["docs", "-markdownlint"],
    ["docs", "config"],
    ["docs", "extensions"],
  ] as const) {
    expect(
      parse({
        compare: {
          "allow-code": {
            [grant]: { [tool]: { extensions: ["rules/no-todo.cjs"] } },
          },
        },
        pilot: 0,
      }).ok
    ).toBe(false);
  }
});

test("named compare code rejects unknown leaf settings", () => {
  expect(
    parse({
      compare: {
        "allow-code": {
          docs: {
            markdownlint: {
              extensions: ["rules/no-todo.cjs"],
              paths: ["docs/**"],
            },
          },
        },
      },
      pilot: 0,
    }).ok
  ).toBe(false);
});
