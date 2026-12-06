import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  oldFindings,
  parseRun,
} from "../src/adapters/rumdl/migrate/markdownlint/findings.ts";

const HEAD =
  "markdownlint-cli2 v0.24.2 (markdownlint v0.42.2)\nLinting: 2 files\n";

test("a run is read with or without a column and a severity", () => {
  const text = `${HEAD}Summary: 3 issues in 2 files
a.md:3 error MD025/single-title/single-h1 Multiple top-level headings [Context: "x"]
a.md:7:1 MD004/ul-style Unordered list style [Expected: asterisk; Actual: dash]
d [x]/b:c.md:1:1 error MD018/no-missing-space-atx No space after hash
`;
  expect(parseRun(text, ["a.md", "d [x]/b:c.md"])).toEqual({
    findings: [
      { line: 3, path: "a.md", rule: "MD025" },
      { line: 7, path: "a.md", rule: "MD004" },
      { line: 1, path: "d [x]/b:c.md", rule: "MD018" },
    ],
    ok: true,
  });
});

test("a clean run is read as no findings", () => {
  expect(parseRun(`${HEAD}Summary: 0 issues in 0 files\n`, ["a.md"])).toEqual({
    findings: [],
    ok: true,
  });
});

test("a run whose count is not the findings read is not usable", () => {
  const text = `${HEAD}Summary: 2 issues in 1 file\na.md:3 error MD025/single-title Multiple\nsomething else entirely\n`;
  expect(parseRun(text, ["a.md"])).toEqual({
    ok: false,
    reason: "markdownlint-cli2 counted 2 findings, and 1 could be read",
  });
  expect(parseRun("no summary at all\n", ["a.md"])).toMatchObject({
    ok: false,
  });
});

test("a finding on a file that was not given leaves the run unread", () => {
  const text = `${HEAD}Summary: 1 issue in 1 file\nother.md:1 error MD041/first-line-heading First line\n`;
  expect(parseRun(text, ["a.md"])).toMatchObject({ ok: false });
});

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ropes-old-md-"));
  await Bun.write(path.join(root, "a.md"), "# One\n\n# Two\n");
  await Bun.write(path.join(root, "docs/b.md"), "#Bad\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const write = (name: string, text: string) =>
  Bun.write(path.join(root, name), text);

test("a repository with no config for the old linter has nothing to run", async () => {
  expect(await oldFindings(root, ["a.md"])).toBeNull();
});

test("a config that is a script is not run", async () => {
  await write(".markdownlint-cli2.cjs", "throw new Error('ran');\n");
  expect(await oldFindings(root, ["a.md"])).toMatchObject({
    ok: false,
    tool: "markdownlint",
  });
});

test("a setup that would write, or change the output, is not run", async () => {
  await write(".markdownlint-cli2.jsonc", '{ "fix": true }\n');
  expect(await oldFindings(root, ["a.md"])).toEqual({
    ok: false,
    reason:
      "`fix` in .markdownlint-cli2.jsonc makes markdownlint-cli2 write, and a comparison writes nothing",
    tool: "markdownlint",
  });
  await write(".markdownlint-cli2.jsonc", '{ "outputFormatters": [] }\n');
  expect(await oldFindings(root, ["a.md"])).toMatchObject({
    ok: false,
    reason:
      "`outputFormatters` in .markdownlint-cli2.jsonc changes what markdownlint-cli2 prints",
  });
});

test("a runner config in a folder of the run is not passed over", async () => {
  await write(".markdownlint.json", "{}\n");
  await write("docs/.markdownlint-cli2.yaml", "fix: true\n");
  expect(await oldFindings(root, ["a.md", "docs/b.md"])).toMatchObject({
    ok: false,
    reason:
      "docs/.markdownlint-cli2.yaml sets markdownlint-cli2 up for one folder, and Ropes did not read what it would do",
  });
});

const installed = path.join(
  import.meta.dir,
  "../../../node_modules/.bin/markdownlint-cli2"
);

test("the old linter's own findings are read from a real run, and nothing is written", async () => {
  if (!(await Bun.file(installed).exists())) {
    console.warn("skipped: markdownlint-cli2 is not installed");
    return;
  }
  await symlink(
    path.join(import.meta.dir, "../../../node_modules"),
    path.join(root, "node_modules")
  );
  await write(
    ".markdownlint-cli2.jsonc",
    '{ "config": { "MD041": false }, "globs": ["**/*.md"] }\n'
  );
  const before = await Bun.file(path.join(root, "docs/b.md")).text();
  expect(await oldFindings(root, ["a.md", "docs/b.md"])).toEqual({
    findings: [
      { line: 3, path: "a.md", rule: "MD025" },
      { line: 1, path: "docs/b.md", rule: "MD018" },
    ],
    ok: true,
    tool: "markdownlint",
  });
  expect(await Bun.file(path.join(root, "docs/b.md")).text()).toBe(before);
});
