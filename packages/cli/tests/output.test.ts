import { expect, test } from "bun:test";
import path from "node:path";

import { withFixture } from "../../core/tests/acceptance-repo.ts";
import { printable } from "../src/output.ts";

test("control and formatting characters print as escapes; layout stays", () => {
  expect(printable("a\u001B[31mb\u009Bc‮d\u007F")).toBe(
    "a\\u001b[31mb\\u009bc\\u202ed\\u007f"
  );
  expect(printable("one\n\ttwo é 日本")).toBe("one\n\ttwo é 日本");
  expect(printable("x\u{E0001}y")).toBe("x\\udb40\\udc01y");
  expect(printable("+a\r\n+b\rc\r")).toBe("+a\r\n+b\\u000dc\\u000d");
});

test("escaped JSON output still parses to the original text", () => {
  const name = "docs/a\u009B‮b.md";
  const text = printable(JSON.stringify({ name }));
  expect(text).not.toContain("\u009B");
  expect(JSON.parse(text)).toEqual({ name });
});

test("a file name cannot write to the terminal through a report", async () => {
  await withFixture(async ({ main, emptyPath }) => {
    await Bun.write(path.join(main.root, "docs/a\u001B[2Jb.md"), "# Title\n");
    const run = await main.rope(["explain", "docs"], { path: emptyPath });
    expect(run.stdout).not.toContain("\u001B");
    expect(run.stdout).toContain("docs/a\\u001b[2Jb.md");
  });
});
