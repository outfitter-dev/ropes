import { expect, test } from "bun:test";

import { inspectSuppressions } from "../src/suppressions.ts";

const inspect = (path: string, content: string) =>
  inspectSuppressions([{ content, path }]);

test("reports native suppression directives with precise source locations", () => {
  const result = inspect(
    "file.ts",
    [
      "// oxlint-disable-next-line no-console",
      "console.log(1); // eslint-disable-line no-console",
      "/* @ts-ignore */",
      "const x = 1;",
      "// @ts-expect-error",
      "const y = 2;",
    ].join("\n")
  );
  expect(result.errors).toEqual([]);
  expect(result.findings.map(({ line, column }) => [line, column])).toEqual([
    [1, 4],
    [2, 20],
    [3, 4],
    [5, 4],
  ]);
});

test("accepts reasons in directives and immediately preceding comments", () => {
  const result = inspect(
    "file.ts",
    [
      "// oxlint-disable-next-line no-console -- Logging is the command output.",
      "console.log(1);",
      "// eslint-disable no-console -- Logging is the command output.",
      "// @ts-ignore: Verify rejection of an invalid typed input.",
      "const x = 1;",
      "// The promise constructor is needed to capture cancellation.",
      "// oxlint-disable-next-line promise/avoid-new",
      "new Promise(() => {});",
      "/* @ts-expect-error Negative argument fixture */",
      "const y = 2;",
    ].join("\n")
  );
  expect(result.findings).toEqual([]);
});

test("ignores comments in strings, regexes, templates and JSX text", () => {
  const result = inspect(
    "file.tsx",
    [
      'const string = "// oxlint-disable-next-line no-console";',
      "const template = `// @ts-ignore`;",
      "const pattern = /oxlint-disable\\/\\/more/;",
      "const el = <div>// @ts-ignore</div>;",
      `const nested = \`\${/* oxlint-disable no-console */ 1}\`;`,
    ].join("\n")
  );
  expect(result.findings).toHaveLength(1);
  expect(result.findings[0]?.line).toBe(5);
});

test("counts real suppressions in test files and ignores prose mentions", () => {
  expect(
    inspect("fixture.test.ts", "// @ts-expect-error\nconst x = 1;").findings
  ).toHaveLength(1);
  expect(
    inspect("fixture.ts", "// This describes @ts-ignore usage.\nconst x = 1;")
      .findings
  ).toEqual([]);
});

test("empty reason markers and a separated comment do not justify a suppression", () => {
  const result = inspect(
    "file.ts",
    [
      "// oxlint-disable no-console -- ",
      "// @ts-expect-error: ",
      "const x = 1;",
      "// A distant comment.",
      "",
      "// @ts-ignore",
      "const y = 2;",
    ].join("\n")
  );
  expect(result.findings.map(({ line }) => line)).toEqual([1, 2, 6]);
});

test("Markdown recognizes native HTML comments outside literal examples", () => {
  const result = inspect(
    "guide.md",
    [
      "<!-- rumdl-disable MD013 -->",
      "Text <!-- rumdl-disable-line MD013 -->",
      "<!-- markdownlint-disable-next-line MD013 -->",
      "<!-- prettier-ignore -->",
      "`<!-- rumdl-disable MD013 -->`",
      "```md",
      "<!-- rumdl-disable MD013 -->",
      "```",
      "",
      "    <!-- rumdl-disable MD013 -->",
      "",
      '<script>const s = "<!-- rumdl-disable MD013 -->";</script>',
      '<div title="<!-- rumdl-disable MD013 -->"></div>',
    ].join("\n")
  );
  expect(result.findings.map(({ line }) => line)).toEqual([1, 2, 3, 4]);
});

test("accepts an adjacent Markdown reason and ignores enabling directives", () => {
  const result = inspect(
    "guide.md",
    [
      "<!-- This command must remain copyable on a single line. -->",
      "<!-- rumdl-disable-next-line MD013 -->",
      "command",
      "<!-- rumdl-enable MD013 -->",
    ].join("\n")
  );
  expect(result.findings).toEqual([]);
});

test("returns incomplete source coverage for invalid syntax", () => {
  const result = inspect("broken.ts", 'const value = "unterminated');
  expect(result.inspected).toEqual([]);
  expect(result.errors).toHaveLength(1);
});

test("ignores Markdown directives in prose positions except disable-line", () => {
  const result = inspect(
    "guide.md",
    [
      "Use <!-- rumdl-disable MD013 --> here.",
      "<!-- rumdl-disable MD013 --> Text beside it.",
      "Text <!-- rumdl-disable-line MD013 -->",
    ].join("\n")
  );
  expect(result.findings.map(({ line }) => line)).toEqual([3]);
});

test("recognizes file configurations that disable a rule and ignores other settings", () => {
  const result = inspect(
    "guide.md",
    [
      '<!-- rumdl-configure-file {"MD013":false} -->',
      '<!-- rumdl-configure-file {"MD013":{"line_length":120}} -->',
      '<!-- rumdl-configure-file {"MD013":true} -->',
      "<!-- rumdl-disable-unknown MD013 -->",
    ].join("\n")
  );
  expect(result.findings.map(({ line }) => line)).toEqual([1]);
});

test("inspects markdown extensions identically", () => {
  const content = "<!-- rumdl-disable MD013 -->";
  expect(inspect("guide.markdown", content).findings).toHaveLength(1);
  expect(inspect("guide.markdown", content).inspected).toEqual([
    "guide.markdown",
  ]);
});

test("uses TypeScript's native line and final-block-line pragma placement", () => {
  const content = [
    "/// @ts-ignore",
    "const first = 1;",
    "/* @ts-ignore",
    " */",
    "const second = 2;",
    "/* an ordinary comment",
    " * @ts-expect-error */",
    "const third = 3;",
    "// @ts-nocheck",
  ].join("\n");
  expect(inspect("file.ts", content).findings.map(({ line }) => line)).toEqual([
    1, 7,
  ]);
  expect(
    inspect("file.ts", "/// @ts-nocheck\nconst x = 1;").findings
  ).toHaveLength(1);
  expect(
    inspect("file.ts", "/* @ts-nocheck */\nconst x = 1;").findings
  ).toEqual([]);
});

test("enable directives do not serve as suppression reasons", () => {
  expect(
    inspect(
      "file.ts",
      "// eslint-enable no-console\n// eslint-disable no-console"
    ).findings
  ).toHaveLength(1);
  expect(
    inspect(
      "guide.md",
      "<!-- rumdl-enable MD013 -->\n<!-- rumdl-disable MD013 -->"
    ).findings
  ).toHaveLength(1);
});

test("a preceding triple-slash pragma cannot explain another suppression", () => {
  expect(
    inspect("file.ts", "/// @ts-ignore\n// oxlint-disable no-console").findings
  ).toHaveLength(2);
});
