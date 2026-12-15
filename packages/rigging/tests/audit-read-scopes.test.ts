import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { buildAuditBriefReview, inspectFiles } from "../src/index.ts";
import type { Finding, SourceFile } from "../src/index.ts";

const finding = (file: SourceFile, line: number, needle: string): Finding => ({
  column: (file.content.split("\n")[line - 1]?.indexOf(needle) ?? -1) + 1,
  line,
  message: "review source read",
  path: file.path,
  rule: "rigging/source-text-test",
});

test("recognizes verified node fs namespace and named reads", () => {
  const file: SourceFile = {
    content: [
      'import * as fs from "node:fs";',
      'import * as fsp from "node:fs/promises";',
      'import { readFileSync } from "node:fs";',
      'import { readFile } from "node:fs/promises";',
      'test("reads", async () => {',
      '  expect(fs.readFileSync("src/a.ts", "utf8")).toContain("a");',
      '  expect(await fsp.readFile("src/b.ts", "utf8")).toContain("b");',
      '  expect(readFileSync("src/c.ts", "utf8")).toContain("c");',
      '  expect(await readFile("src/d.ts", "utf8")).toContain("d");',
      "});",
      "",
    ].join("\n"),
    path: "tests/fs-reads.test.ts",
  };
  const review = buildAuditBriefReview(
    [
      finding(file, 6, "readFileSync"),
      finding(file, 7, "readFile"),
      finding(file, 8, "readFileSync"),
      finding(file, 9, "readFile"),
    ],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => ({
      consumer: item.consumers[0],
      read: item.read.kind,
      unknown: item.unknown,
    }))
  ).toMatchObject([
    { consumer: { kind: "evidence" }, read: "read-file-sync", unknown: null },
    { consumer: { kind: "evidence" }, read: "read-file", unknown: null },
    { consumer: { kind: "evidence" }, read: "read-file-sync", unknown: null },
    { consumer: { kind: "evidence" }, read: "read-file", unknown: null },
  ]);
});

test.each(["* as fs", "fs"])(
  "uses the detector's property-name location for import %s",
  async (binding) => {
    const root = await mkdtemp(path.join(tmpdir(), "rigging-fs-read-"));
    try {
      const file: SourceFile = {
        content: [
          `import ${binding} from "node:fs/promises";`,
          'test("read", async () => {',
          '  expect(await fs.readFile("src/a.ts", "utf8")).toContain("a");',
          "});",
          "",
        ].join("\n"),
        path: "fs-read.test.ts",
      };
      await Bun.write(path.join(root, file.path), file.content);
      const report = await inspectFiles(root, [file.path]);
      const sourceText = report.findings.filter(
        ({ rule }) => rule === "rigging/source-text-test"
      );
      expect(sourceText).toHaveLength(1);
      expect(sourceText[0]).toMatchObject({
        column: finding(file, 3, "readFile").column,
        line: 3,
      });
      expect(
        buildAuditBriefReview(sourceText, [file]).sourceTextTests[0]
      ).toMatchObject({
        consumers: [{ kind: "evidence", matcher: "to-contain" }],
        read: { kind: "read-file" },
        unknown: null,
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);

test("refuses unverified and shadowed read bindings", () => {
  const file: SourceFile = {
    content: [
      'import * as fs from "node:fs/promises";',
      'import { readFile } from "node:fs/promises";',
      'test("namespace shadow", async (fs) => {',
      '  expect(await fs.readFile("src/a.ts", "utf8")).toContain("a");',
      "});",
      'test("named shadow", async () => {',
      "  const readFile = fixture.read;",
      '  expect(await readFile("src/b.ts", "utf8")).toContain("b");',
      "});",
      'test("unknown namespace", async () => {',
      '  expect(await other.readFile("src/c.ts", "utf8")).toContain("c");',
      "});",
      'test("Bun shadow", async (Bun) => {',
      '  expect(await Bun.file("src/d.ts").text()).toContain("d");',
      "});",
      "",
    ].join("\n"),
    path: "tests/shadowed-reads.test.ts",
  };
  const review = buildAuditBriefReview(
    [
      finding(file, 4, "readFile"),
      finding(file, 8, "readFile"),
      finding(file, 11, "readFile"),
      finding(file, 14, "Bun.file"),
    ],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => ({
      consumers: item.consumers,
      unknown: item.unknown,
    }))
  ).toEqual([
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [], unknown: "read-call-unmatched" },
    { consumers: [], unknown: "read-call-unmatched" },
  ]);
});

test("constructors and accessors bound direct evidence without crossing scopes", () => {
  const file: SourceFile = {
    content: [
      'import { expect, test } from "bun:test";',
      'test("class scopes", () => {',
      "  class Fixture {",
      "    constructor() {",
      '      this.text = Bun.file("src/a.ts").text();',
      '      expect(Bun.file("src/b.ts").text()).toContain("b");',
      "    }",
      "    get checked() {",
      '      expect(this.text).toContain("a");',
      '      return expect(Bun.file("src/c.ts").text()).toContain("c");',
      "    }",
      "    set checked(value: boolean) {",
      '      expect(Bun.file("src/d.ts").text()).toContain(String(value));',
      "    }",
      "  }",
      "  void Fixture;",
      "});",
      "",
    ].join("\n"),
    path: "tests/class-scopes.test.ts",
  };
  const review = buildAuditBriefReview(
    [
      finding(file, 5, "Bun.file"),
      finding(file, 6, "Bun.file"),
      finding(file, 10, "Bun.file"),
      finding(file, 13, "Bun.file"),
    ],
    [file]
  );
  expect(
    review.sourceTextTests.map((item) => ({
      evidence: item.consumers.filter(({ kind }) => kind === "evidence"),
      unknown: item.unknown,
    }))
  ).toMatchObject([
    { evidence: [], unknown: "no-direct-consumer" },
    { evidence: [{ matcher: "to-contain" }], unknown: null },
    { evidence: [{ matcher: "to-contain" }], unknown: null },
    { evidence: [{ matcher: "to-contain" }], unknown: null },
  ]);
  expect(
    review.sourceTextTests[0]?.consumers.map(({ location }) => location.line)
  ).toEqual([6]);
});
