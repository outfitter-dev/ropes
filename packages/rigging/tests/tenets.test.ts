import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  buildAuditBrief,
  inspectFiles,
  renderAuditBriefMarkdown,
} from "../src/index.ts";

test("inspectFiles reads only explicit planned files and detects Tenet 1 source-text tests and Tenet 4 suppression clusters", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rigging-tenets-"));
  try {
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, "tests"), { recursive: true });
    await Bun.write(
      path.join(root, "src/a.ts"),
      [
        "// oxlint-disable-next-line eslint(no-console) -- CLI stdout output",
        'console.log("a");',
        "// oxlint-disable-next-line eslint(no-console) -- cli stdout output!",
        'console.log("b");',
        "",
      ].join("\n")
    );
    await Bun.write(
      path.join(root, "src/b.ts"),
      [
        "// oxlint-disable-next-line eslint(no-console) --   CLI   stdout output",
        'console.log("c");',
        "",
      ].join("\n")
    );
    await Bun.write(
      path.join(root, "tests/conventions.test.ts"),
      [
        'import { expect, test } from "bun:test";',
        'test("no foo", async () => {',
        '  const text = await Bun.file("src/a.ts").text();',
        '  expect(text).toContain("console");',
        "});",
        "",
      ].join("\n")
    );
    // Unplanned file with an unexplained suppression — must NOT be read!
    await Bun.write(
      path.join(root, "src/unplanned.ts"),
      "// oxlint-disable-next-line eslint(no-console)\nconsole.log('ignored');\n"
    );

    const report = await inspectFiles(root, [
      "src/a.ts",
      "src/b.ts",
      "tests/conventions.test.ts",
    ]);
    expect(report.coverage.filesRead).toBe(3);
    expect(report.findings.some((f) => f.path === "src/unplanned.ts")).toBe(
      false
    );
    expect(
      report.findings.filter((f) => f.rule === "rigging/source-text-test")
    ).toHaveLength(1);
    expect(
      report.findings.filter(
        (f) => f.rule === "rigging/recurring-suppression-reason"
      )
    ).toHaveLength(3);

    const brief = buildAuditBrief(root, report.findings);
    expect(brief.totalFindings).toBe(4);
    expect(brief.items.map((item) => item.rule)).toEqual([
      "rigging/recurring-suppression-reason",
      "rigging/source-text-test",
    ]);
    const markdown = renderAuditBriefMarkdown(brief);
    expect(markdown).toContain("## Rigging Audit Brief");
    expect(markdown).toContain("`rigging/source-text-test`");
    expect(markdown).toContain("`rigging/recurring-suppression-reason`");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("source-text-test ignores scratch temp-dir fixture tests while catching repo-anchored reads", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "rigging-precision-"));
  try {
    await mkdir(path.join(root, "tests"), { recursive: true });
    await Bun.write(
      path.join(root, "tests/scratch-fixture.test.ts"),
      [
        'import { expect, test } from "bun:test";',
        'import { mkdtemp } from "node:fs/promises";',
        'import { tmpdir } from "node:os";',
        'import path from "node:path";',
        'test("temp fixture", async () => {',
        '  const dir = await mkdtemp(path.join(tmpdir(), "fixture-"));',
        '  await Bun.write(path.join(dir, "src/app.ts"), "export const x = 1;");',
        '  const out = await Bun.file(path.join(dir, "src/app.ts")).text();',
        '  expect(out).toContain("export");',
        "});",
        "",
      ].join("\n")
    );
    await Bun.write(
      path.join(root, "tests/repo-boundary.test.ts"),
      [
        'import { expect, test } from "bun:test";',
        'import { readFileSync } from "node:fs";',
        'import { join } from "node:path";',
        'const root = join(import.meta.dirname, "../packages/ui");',
        'test("reads repo source", () => {',
        '  const text = readFileSync(join(root, "src/button.tsx"), "utf8");',
        '  expect(text).toContain("button");',
        "});",
        "",
      ].join("\n")
    );
    await Bun.write(
      path.join(root, "tests/repo-const-scratch.test.ts"),
      [
        'import { expect, test } from "bun:test";',
        'import { mkdtempSync, readFileSync } from "node:fs";',
        'import path from "node:path";',
        'const SOURCE = path.join(__dirname, "../src/app.ts");',
        'test("reads source with encoding arg alongside scratch setup", () => {',
        '  mkdtempSync("/tmp/x-");',
        '  expect(readFileSync(SOURCE, "utf8")).toContain("export");',
        "});",
        "",
      ].join("\n")
    );
    const report = await inspectFiles(root, [
      "tests/scratch-fixture.test.ts",
      "tests/repo-boundary.test.ts",
      "tests/repo-const-scratch.test.ts",
    ]);
    const stt = report.findings.filter(
      (f) => f.rule === "rigging/source-text-test"
    );
    expect(stt.map((f) => f.path).toSorted()).toEqual([
      "tests/repo-boundary.test.ts",
      "tests/repo-const-scratch.test.ts",
    ]);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
