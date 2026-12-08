import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { buildAuditBrief, inspectFiles } from "../src/index.ts";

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
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
