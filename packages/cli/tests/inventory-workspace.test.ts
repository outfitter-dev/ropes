import { expect, test } from "bun:test";
import { symlink } from "node:fs/promises";
import path from "node:path";

import { InventoryReportSchema } from "@ropes/core";

import { json, withFixture } from "../../core/tests/acceptance-repo.ts";

const manifest = (root: string, scripts: Record<string, string>) =>
  Bun.write(path.join(root, "package.json"), JSON.stringify({ scripts }));

test("workspace preparation preserves relative calls, hooks and caller order", async () => {
  await withFixture(async ({ main }) => {
    await manifest(main.root, {
      check: "bun run --cwd apps/demo check && bun test",
    });
    await manifest(path.join(main.root, "apps/demo"), {
      check:
        "bun run --cwd ../../packages/ui build && next typegen && tsc --noEmit",
    });
    await manifest(path.join(main.root, "packages/ui"), {
      build: "tsc -p build.json",
      prebuild: "touch executed",
    });
    const before = await main.files();
    const run = await main.rope(["inventory", "--json"]);
    expect(run.exitCode).toBe(0);
    const report = InventoryReportSchema.parse(json(run));
    expect(report.schemaVersion).toBe(9);
    expect(report.steps.map((step) => step.command)).toEqual([
      "touch executed",
      "tsc -p build.json",
      "next typegen",
      "tsc --noEmit",
      "bun test",
    ]);
    expect(report.steps[0]?.chain).toEqual([
      "check",
      "apps/demo/check",
      "packages/ui/build",
      "packages/ui/prebuild",
    ]);
    expect(report.steps[1]).toMatchObject({
      obligations: [{ kind: "prepare", source: "packages/ui/package.json" }],
    });
    expect(report.steps[2]).toMatchObject({
      obligations: [{ kind: "prepare", source: "apps/demo/package.json" }],
    });
    expect(await main.files()).toEqual(before);
  });
});

test("rejects traversal and links, including a linked segment before ..", async () => {
  await withFixture(async ({ main }) => {
    const targets = [
      "../outside",
      "/tmp",
      "alias",
      "alias/../real",
      "linked",
      "missing",
    ];
    await manifest(main.root, {
      check: targets.map((dir) => `bun run --cwd ${dir} check`).join(" && "),
    });
    const real = path.join(main.root, "real");
    await manifest(real, { check: "echo secret" });
    await symlink(real, path.join(main.root, "alias"));
    await Bun.write(path.join(main.root, "linked/file"), "");
    await symlink(
      path.join(real, "package.json"),
      path.join(main.root, "linked/package.json")
    );
    const run = await main.rope(["inventory", "--json"]);
    expect(run.exitCode).toBe(2);
    expect(run.stdout).not.toContain("secret");
    expect(
      InventoryReportSchema.parse(json(run)).steps.map((step) => step.status)
    ).toEqual(targets.map(() => "invalid"));
  });
});

test("detects cross-package recursion without suppressing repeated calls", async () => {
  await withFixture(async ({ main }) => {
    const call = "bun --cwd child run check";
    await manifest(main.root, { check: `${call} && ${call}` });
    await manifest(path.join(main.root, "child"), {
      check: "bun run --cwd .. check",
    });
    const run = await main.rope(["inventory", "--json"]);
    expect(run.exitCode).toBe(2);
    const cycle = { chain: ["check", "child/check", "check"], status: "cycle" };
    expect(json(run)).toMatchObject({ steps: [cycle, cycle] });
  });
});

test("reports wrapper evidence without evaluating a computed reporter", async () => {
  await withFixture(async ({ main }) => {
    await manifest(main.root, {
      check: "bash scripts/check.sh src",
      precheck: "test -d deps || ./bootstrap.sh",
    });
    await Bun.write(
      path.join(main.root, "scripts/check.sh"),
      [
        "#!/bin/bash",
        'rope check "$@" --json | bun "$(dirname "$0")/report.ts"',
        `statuses=("\${PIPESTATUS[@]}")`,
        `exit "\${statuses[0]}"`,
        "touch executed",
      ].join("\n")
    );
    const before = await main.files();
    const run = await main.rope(["inventory", "--json"]);
    expect(json(run)).toMatchObject({
      steps: [
        {
          action: "review",
          obligations: [{ kind: "prepare", source: "package.json" }],
        },
        {
          action: "review",
          obligations: [
            { kind: "report", line: 2, source: "scripts/check.sh" },
            { kind: "preserve-exit", line: 4, source: "scripts/check.sh" },
          ],
        },
      ],
    });
    const text = await main.rope(["inventory"]);
    expect(text.stdout).toContain("report (scripts/check.sh:2)");
    expect(await main.files()).toEqual(before);
  });
});

test("one shared step limit stops workspace expansion before later calls", async () => {
  await withFixture(async ({ main }) => {
    const calls = Array.from({ length: 3 }, () => "bun run --cwd=child check");
    await manifest(main.root, { check: [...calls, "bun test"].join(" && ") });
    await manifest(path.join(main.root, "child"), {
      check: Array.from({ length: 128 }, () => "oxlint src").join(" && "),
    });
    const result = await main.rope(["inventory", "--json"]);
    expect(result.exitCode).toBe(2);
    const { steps } = InventoryReportSchema.parse(json(result));
    expect(steps).toHaveLength(257);
    expect(steps.at(-1)?.status).toBe("limit");
  });
});

test("script names and captured reporter statuses cannot prove obligations", async () => {
  await withFixture(async ({ main }) => {
    await manifest(main.root, {
      build: "echo hello && tsc --noEmit",
      check: "bun run build && bash report.sh",
    });
    await Bun.write(
      path.join(main.root, "report.sh"),
      [
        "rope check --json | bun report.ts",
        `codes=("\${PIPESTATUS[@]}")`,
        `exit "\${codes[1]}"`,
      ].join("\n")
    );
    const result = await main.rope(["inventory", "--json"]);
    const { steps } = InventoryReportSchema.parse(json(result));
    expect(steps.map((step) => step.obligations)).toEqual([
      undefined,
      undefined,
      [{ kind: "report", line: 1, source: "report.sh" }],
    ]);
  });
});

test("preparation follows a real hook through delegation, never a matching name alone", async () => {
  await withFixture(async ({ main }) => {
    await manifest(main.root, {
      check: "bun run --cwd app precheck",
      delegate: "bun run --cwd app generate",
      precheck: "bun run delegate",
    });
    await manifest(path.join(main.root, "app"), {
      generate: "touch generated",
      precheck: "echo explicit",
    });
    const result = await main.rope(["inventory", "--json"]);
    const { steps } = InventoryReportSchema.parse(json(result));
    expect(steps.map((step) => step.obligations)).toEqual([
      [{ kind: "prepare", source: "package.json" }],
      undefined,
    ]);
  });
});
