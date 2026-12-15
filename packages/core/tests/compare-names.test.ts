import { expect, test } from "bun:test";

import { allowing } from "../src/commands/compare-allow.ts";
import type { NamedCode } from "../src/contracts/config.ts";
import { fakeAdapter } from "./fake-adapter.ts";

const markdown = { ...fakeAdapter({}), replacedTool: "old-md" };
const style = { ...fakeAdapter({}), replacedTool: "old-css" };
const tools = [markdown, style];
const names: NamedCode = {
  docs: { "old-md": { extensions: ["rules/docs.cjs"] } },
  shared: {
    "old-css": { config: ["css.cjs"] },
    "old-md": { config: ["md.cjs"], extensions: ["rules/shared.cjs"] },
  },
};

const selected = (asked?: string[]) => {
  const result = allowing(asked, tools, { "allow-code": names });
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.of;
};

test("a declaration grants nothing until requested and cannot enable a whole kind", () => {
  expect(selected()(markdown).files).toBeUndefined();
  const of = selected(["docs"]);
  expect(of(markdown).size).toBe(0);
  expect(of(markdown).files).toEqual({ extensions: ["rules/docs.cjs"] });
  expect(of(style).files).toBeUndefined();
  expect(of(fakeAdapter({})).files).toBeUndefined();
});

test("names combine exact entries within each tool and kind", () => {
  const of = selected(["docs", "shared", "docs"]);
  expect(of(markdown).files).toEqual({
    config: ["md.cjs"],
    extensions: ["rules/docs.cjs", "rules/shared.cjs"],
  });
  expect(of(style).files).toEqual({ config: ["css.cjs"] });
  expect(of(style).has("config")).toBe(false);
});

test("an explicit broad permission only supersedes entries in its own scope", () => {
  const of = selected(["shared", "config"]);
  expect(of(markdown).has("config")).toBe(true);
  expect(of(markdown).has("extensions")).toBe(false);
  expect(of(markdown).files).toEqual({ extensions: ["rules/shared.cjs"] });
  const byTool = selected(["shared", "old-md"]);
  expect([...byTool(markdown)]).toEqual(["config", "extensions"]);
  expect(byTool(style).size).toBe(0);
  expect(byTool(style).files).toEqual({ config: ["css.cjs"] });
});

test("unknown names list all choices and cannot select inherited properties", () => {
  for (const name of ["wrong", "constructor", "toString"]) {
    const result = allowing([name], tools, { "allow-code": names });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain(
        "config, extensions, old-md, old-css, docs, shared"
      );
    }
  }
});

test("a selected name cannot shadow a tool or name a tool with no reader", () => {
  const table = {
    "allow-code": {
      legacy: { unrecognized: { config: ["a.cjs"] } },
      "old-md": { "old-css": { config: ["a.cjs"] } },
      ...names,
    },
  };
  expect(allowing(["old-md"], tools, table).ok).toBe(false);
  expect(allowing(["legacy"], tools, table).ok).toBe(false);
  expect(allowing(["docs", "legacy"], tools, table).ok).toBe(false);
  expect(allowing(undefined, tools, table).ok).toBe(true);
  expect(allowing(["docs"], tools, table).ok).toBe(true);
});
