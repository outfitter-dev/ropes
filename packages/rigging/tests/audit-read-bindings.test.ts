import { expect, test } from "bun:test";

import { buildAuditBriefReview } from "../src/index.ts";
import type { Finding, SourceFile } from "../src/index.ts";

const finding = (file: SourceFile, line: number, needle: string): Finding => ({
  column: (file.content.split("\n")[line - 1]?.indexOf(needle) ?? -1) + 1,
  line,
  message: "review source read",
  path: file.path,
  rule: "rigging/source-text-test",
});

const unknowns = (file: SourceFile, findings: readonly Finding[]) =>
  buildAuditBriefReview(findings, [file]).sourceTextTests.map(
    ({ consumers, unknown }) => ({ consumers, unknown })
  );

test("enclosing and destructured bindings shadow verified fs imports", () => {
  const file: SourceFile = {
    content: [
      'import * as fs from "node:fs/promises";',
      'import { readFile } from "node:fs/promises";',
      'test("outer shadow", async () => {',
      "  const fs = fixture.fs;",
      "  async function nested() {",
      '    expect(await fs.readFile("src/a.ts")).toContain("a");',
      "  }",
      "  await nested();",
      "});",
      'test("destructured shadow", async () => {',
      "  const { readFile } = fixture;",
      '  expect(await readFile("src/b.ts")).toContain("b");',
      "});",
      "",
    ].join("\n"),
    path: "tests/enclosing-shadow.test.ts",
  };
  expect(
    unknowns(file, [
      finding(file, 6, "readFile"),
      finding(file, 12, "readFile"),
    ])
  ).toEqual([
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [], unknown: "read-call-unmatched" },
  ]);
});

test("type-only fs imports do not establish runtime read bindings", () => {
  const file: SourceFile = {
    content: [
      'import type * as fs from "node:fs/promises";',
      'import { type readFile } from "node:fs/promises";',
      'test("types", async () => {',
      '  expect(await fs.readFile("src/a.ts")).toContain("a");',
      '  expect(await readFile("src/b.ts")).toContain("b");',
      "});",
      "",
    ].join("\n"),
    path: "tests/type-only-reads.test.ts",
  };
  expect(
    unknowns(file, [finding(file, 4, "readFile"), finding(file, 5, "readFile")])
  ).toEqual([
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [], unknown: "read-call-unmatched" },
  ]);
});

test("a default Bun import from another module shadows the runtime global", () => {
  const file: SourceFile = {
    content: [
      'import Bun from "fixture-runtime";',
      'test("shadow", async () => {',
      '  expect(await Bun.file("src/a.ts").text()).toContain("a");',
      "});",
      "",
    ].join("\n"),
    path: "tests/imported-bun.test.ts",
  };
  expect(unknowns(file, [finding(file, 3, "Bun.file")])).toEqual([
    { consumers: [], unknown: "read-call-unmatched" },
  ]);
});

test("named expressions shadow read bindings only inside the expression", () => {
  const file: SourceFile = {
    content: [
      'import * as fs from "node:fs/promises";',
      'test("local function", async function Bun() {',
      '  expect(await Bun.file("src/a.ts").text()).toContain("a");',
      "});",
      'test("local class", async () => {',
      "  const Fixture = class fs {",
      "    async inspect() {",
      '      expect(await fs.readFile("src/b.ts")).toContain("b");',
      "    }",
      "  };",
      '  expect(await fs.readFile("src/c.ts")).toContain("c");',
      "});",
      'test("runtime", async () => {',
      '  expect(await Bun.file("src/d.ts").text()).toContain("d");',
      "});",
    ].join("\n"),
    path: "tests/expression-scopes.test.ts",
  };
  expect(
    unknowns(file, [
      finding(file, 3, "Bun.file"),
      finding(file, 8, "readFile"),
      finding(file, 11, "readFile"),
      finding(file, 14, "Bun.file"),
    ])
  ).toMatchObject([
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [{ kind: "evidence" }], unknown: null },
    { consumers: [{ kind: "evidence" }], unknown: null },
  ]);
});
