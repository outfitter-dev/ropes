import { expect, test } from "bun:test";

import { inspectSuppressions } from "../src/suppressions.ts";

const inspect = (path: string, content: string) =>
  inspectSuppressions([{ content, path }]);

test("ignores multiline JSX text while preserving expression comments", () => {
  const result = inspect(
    "view.tsx",
    [
      "const view = <main>",
      "// oxlint-disable no-console",
      "/* @ts-ignore */",
      "<section>",
      "// eslint-disable no-console",
      "{ /* oxlint-disable no-console */ 1 }",
      "</section>",
      "</main>;",
    ].join("\n")
  );
  expect(result.errors).toEqual([]);
  expect(result.findings.map(({ line }) => line)).toEqual([6]);
});

test("finds native directives in blockquotes and file configuration beside prose", () => {
  const result = inspect(
    "guide.md",
    [
      "> <!-- rumdl-disable-next-line MD013 -->",
      "> Text.",
      'Text <!-- rumdl-configure-file {"MD013":false} -->',
    ].join("\n")
  );
  expect(result.findings.map(({ line, column }) => [line, column])).toEqual([
    [1, 8],
    [3, 11],
  ]);
});

test("maps multiline quote and list HTML spans to exact source offsets", () => {
  for (const prefix of ["> ", "  "]) {
    const content = [
      prefix === "  " ? "- List item" : "> Quoted text",
      `${prefix}<!-- A reason`,
      `${prefix}that spans lines. -->`,
      `${prefix}<!-- rumdl-disable-next-line MD013 -->`,
      `${prefix}Text.`,
    ].join("\n");
    expect(inspect("guide.md", content).errors).toEqual([]);
    expect(inspect("guide.md", content).findings).toEqual([]);
  }
});
