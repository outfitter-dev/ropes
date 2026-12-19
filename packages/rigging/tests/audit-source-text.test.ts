import { expect, test } from "bun:test";

import { buildAuditBriefReview } from "../src/index.ts";
import type { Finding, SourceFile } from "../src/index.ts";

const finding = (file: SourceFile, line: number): Finding => ({
  column: (file.content.split("\n")[line - 1]?.indexOf("Bun.file") ?? -1) + 1,
  line,
  message: "review source read",
  path: file.path,
  rule: "rigging/source-text-test",
});

test("preserves direct expect containment across the reviewed assertion shapes", () => {
  const file: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("binary shape", async () => {',
      '  expect("kept".endsWith(await Bun.file("src/a.ts").text())).toBe(true);',
      "});",
      'test("kept shape", async () => {',
      "  await inRoot(async () => {",
      '    expect("copy").toEndWith(await Bun.file("src/b.ts").text());',
      "  });",
      "});",
      'test("other bounded shapes", async () => {',
      '  expect(await Bun.file("src/c.ts").text()).toEqual("value");',
      '  expect(await Bun.file("src/d.ts").json()).toMatchObject({});',
      "});",
      "",
    ].join("\n"),
    path: "tests/reviewed-shapes.test.ts",
  };
  const review = buildAuditBriefReview(
    [finding(file, 3), finding(file, 7), finding(file, 11), finding(file, 12)],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => ({
      evidence: item.consumers.filter(({ kind }) => kind === "evidence"),
      unknown: item.unknown,
    }))
  ).toMatchObject([
    { evidence: [{ matcher: "to-be" }], unknown: null },
    { evidence: [{ matcher: "to-end-with" }], unknown: null },
    { evidence: [{ matcher: "to-equal" }], unknown: null },
    { evidence: [{ matcher: "to-match-object" }], unknown: null },
  ]);
});

test("does not call an arbitrary object's test method regex evidence", () => {
  const file: SourceFile = {
    content: [
      'import { test } from "bun:test";',
      'test("object method", async () => {',
      '  object.test(await Bun.file("src/a.ts").text());',
      "});",
      "",
    ].join("\n"),
    path: "tests/object-test.test.ts",
  };
  expect(
    buildAuditBriefReview([finding(file, 3)], [file]).sourceTextTests[0]
  ).toMatchObject({ consumers: [], unknown: "no-supported-consumer" });
});

test("keeps direct evidence inside function declarations and methods without crossing them", () => {
  const file: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("scopes", async () => {',
      "  async function check() {",
      '    expect(await Bun.file("src/a.ts").text()).toEqual("a");',
      "  }",
      "  const helper = {",
      "    async check() {",
      '      expect(await Bun.file("src/b.ts").json()).toMatchObject({});',
      "    },",
      "  };",
      "  await check();",
      "  await helper.check();",
      "});",
      "",
    ].join("\n"),
    path: "tests/function-scopes.test.ts",
  };
  const review = buildAuditBriefReview(
    [finding(file, 4), finding(file, 8)],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => item.consumers[0]?.matcher)
  ).toEqual(["to-equal", "to-match-object"]);
  expect(review.sourceTextTests.every((item) => item.unknown === null)).toBe(
    true
  );
});
