import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  buildAuditBrief,
  buildAuditBriefReview,
  inspectFiles,
  renderAuditBriefMarkdown,
} from "../src/index.ts";
import type { Finding, SourceFile } from "../src/index.ts";

const finding = (file: SourceFile, line: number): Finding => ({
  column: (file.content.split("\n")[line - 1]?.indexOf("Bun.file") ?? -1) + 1,
  line,
  message: "review source read",
  path: file.path,
  rule: "rigging/source-text-test",
});

test("keeps the JSON contract and emits structural review evidence without source text", () => {
  const file: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("mixed", async () => {',
      '  expect(await Bun.file("secret://DO_NOT_LEAK").text()).toContain("SENTINEL_TOKEN");',
      '  expect("unrelated secret").toMatch(/SENTINEL_PATTERN/u);',
      "});",
      "",
    ].join("\n"),
    path: "tests/mixed.test.ts",
  };
  const findings = [finding(file, 3)];
  const brief = buildAuditBrief("/repo", findings);
  expect(brief).toEqual({
    items: [
      {
        count: 1,
        paths: [file.path],
        prompt:
          "Verify whether the source-text convention belongs in a lint rule; before retiring any test, demonstrate that the replacement catches the same invalid inputs, or record a reviewed [[rigging.acknowledgments]] entry.",
        rule: "rigging/source-text-test",
      },
    ],
    root: "/repo",
    schemaVersion: 1,
    totalFindings: 1,
  });

  const review = buildAuditBriefReview(findings, [file]);
  expect(review.sourceTextTests[0]).toMatchObject({
    consumers: [
      { kind: "evidence", matcher: "to-contain" },
      { kind: "inferred", matcher: "to-match" },
    ],
    read: { kind: "bun-file", line: 3, path: file.path },
    unknown: null,
  });
  const output = JSON.stringify(review);
  const markdown = renderAuditBriefMarkdown(brief, review);
  for (const secret of ["DO_NOT_LEAK", "SENTINEL_TOKEN", "SENTINEL_PATTERN"]) {
    expect(output).not.toContain(secret);
    expect(markdown).not.toContain(secret);
  }
  expect(markdown).toContain("form: bun-file");
  expect(markdown).toContain("matcher: to-contain");
});

test("keeps the link unknown when only an unrelated matcher is inferred", () => {
  const file: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("unrelated", async () => {',
      '  const text = await Bun.file("src/a.ts").text();',
      '  expect("other").toContain("the");',
      "  void text;",
      "});",
      "",
    ].join("\n"),
    path: "tests/unrelated.test.ts",
  };
  expect(
    buildAuditBriefReview([finding(file, 3)], [file]).sourceTextTests[0]
  ).toMatchObject({
    consumers: [{ kind: "inferred", matcher: "to-contain" }],
    unknown: "no-direct-consumer",
  });
});

test("reports helper and module-level links as unknown", () => {
  const moduleFile: SourceFile = {
    content: [
      'const text = await Bun.file("src/a.ts").text();',
      'test("uses fixture", () => expect(text).toContain("export"));',
      "",
    ].join("\n"),
    path: "tests/module.test.ts",
  };
  expect(
    buildAuditBriefReview([finding(moduleFile, 1)], [moduleFile])
      .sourceTextTests[0]
  ).toMatchObject({ consumers: [], unknown: "read-outside-test" });

  const nestedFile: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("nested", async () => {',
      '  const text = await Bun.file("src/a.ts").text();',
      "  expect.assertions(1);",
      "  expect.extend({});",
      '  [1].map(() => expect(text).toContain("nested"));',
      "});",
      "",
    ].join("\n"),
    path: "tests/nested.test.ts",
  };
  expect(
    buildAuditBriefReview([finding(nestedFile, 3)], [nestedFile])
      .sourceTextTests[0]
  ).toMatchObject({ consumers: [], unknown: "no-supported-consumer" });

  const nestedRead: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("nested read", () => {',
      "  [1].map(async () =>",
      '    expect(await Bun.file("src/a.ts").text()).toContain("nested")',
      "  );",
      "});",
      "",
    ].join("\n"),
    path: "tests/nested-read.test.ts",
  };
  expect(
    buildAuditBriefReview([finding(nestedRead, 4)], [nestedRead])
      .sourceTextTests[0]
  ).toMatchObject({
    consumers: [{ kind: "evidence", matcher: "to-contain" }],
    unknown: null,
  });
});

test("recognizes direct non-expect consumers", () => {
  const file: SourceFile = {
    content: [
      'import { test } from "bun:test";',
      'test("direct", async () => {',
      '  (await Bun.file("src/a.ts").text()).includes("x");',
      '  /x/u.test(await Bun.file("src/b.ts").text());',
      '  (await Bun.file("src/c.ts").text()).matchAll(/x/gu);',
      "});",
      "",
    ].join("\n"),
    path: "tests/direct.test.ts",
  };
  const review = buildAuditBriefReview(
    [finding(file, 3), finding(file, 4), finding(file, 5)],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => ({
      consumers: item.consumers.filter(({ kind }) => kind === "evidence"),
      unknown: item.unknown,
    }))
  ).toMatchObject([
    { consumers: [{ kind: "evidence", matcher: "includes" }], unknown: null },
    {
      consumers: [{ kind: "evidence", matcher: "regex-test" }],
      unknown: null,
    },
    { consumers: [{ kind: "evidence", matcher: "match-all" }], unknown: null },
  ]);
});

test("aligns a non-expect consumer with the source-text detector", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-audit-consumer-"));
  try {
    const file: SourceFile = {
      content: [
        'import { test } from "bun:test";',
        'test("includes", async () => {',
        '  (await Bun.file("src/a.ts").text()).includes("private");',
        "});",
        "",
      ].join("\n"),
      path: "consumer.test.ts",
    };
    await Bun.write(path.join(root, file.path), file.content);
    const report = await inspectFiles(root, [file.path]);
    const sourceText = report.findings.filter(
      ({ rule }) => rule === "rigging/source-text-test"
    );
    expect(sourceText).toHaveLength(1);
    expect(
      buildAuditBriefReview(sourceText, [file]).sourceTextTests[0]?.consumers[0]
    ).toMatchObject({ kind: "evidence", matcher: "includes" });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("reports snapshot categories without retaining template or snapshot literals", () => {
  const marker = `${String.fromCodePoint(36)}{PRIVATE_ROOT}`;
  const file: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("snapshots", async () => {',
      `  expect(await Bun.file(\`${marker}/src/a.ts\`).text()).toMatchInlineSnapshot(\`PRIVATE_SNAPSHOT\`);`,
      '  expect(await Bun.file("secret://SECOND").text()).toMatchSnapshot();',
      "});",
      "",
    ].join("\n"),
    path: "tests/snapshots.test.ts",
  };
  const review = buildAuditBriefReview(
    [finding(file, 3), finding(file, 4)],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => item.consumers[0]?.matcher)
  ).toEqual(["to-match-inline-snapshot", "to-match-snapshot"]);
  const output = JSON.stringify(review);
  const markdown = renderAuditBriefMarkdown(
    buildAuditBrief("/repo", [finding(file, 3), finding(file, 4)]),
    review
  );
  for (const secret of ["PRIVATE_ROOT", "PRIVATE_SNAPSHOT", "SECOND"]) {
    expect(output).not.toContain(secret);
    expect(markdown).not.toContain(secret);
  }
});
