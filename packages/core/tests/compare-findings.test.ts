import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter } from "../src/adapters/adapter.ts";
import type { ReplacedRun } from "../src/adapters/replaced.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fakeAdapter } from "./fake-adapter.ts";

const finding = (file: string, line: number, rule: string) => ({
  fixable: false,
  message: "bad",
  path: file,
  range: { start: { column: 1, line } },
  rule,
  severity: "error" as const,
  source: "fake",
});

/** A Markdown check with `ours` on a.md, which took over from `old`. */
const replacing = (
  old: ReplacedRun | null,
  ours: readonly (readonly [number, string])[] = []
) => {
  const asked: (readonly string[])[] = [];
  const fake = fakeAdapter({
    check: ({ path: file }) =>
      Promise.resolve(
        file === "a.md" && ours.length > 0
          ? {
              findings: ours.map(([line, rule]) => finding(file, line, rule)),
              status: "findings",
            }
          : { findings: [], status: "passed" }
      ),
  });
  const adapter: Adapter = {
    ...fake,
    replaces: (_root, paths) => {
      asked.push(paths);
      return Promise.resolve(old);
    },
  };
  return { adapter, asked, fake };
};

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-findings-")));
  await mkdir(path.join(root, ".git"));
  await Bun.write(path.join(root, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(root, "a.md"), "# A\n");
  await Bun.write(path.join(root, "b.md"), "# B\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const run = async (adapter: Adapter, json = true) => {
  const command = createCommands({ adapters: () => [adapter] }).compare;
  if (!command) {
    throw new Error("no compare command");
  }
  const response = await command({ cwd: root, json, paths: [] });
  return {
    ...response,
    report: json
      ? CompareReportSchema.parse(JSON.parse(response.output ?? ""))
      : undefined,
  };
};

const old = (...findings: (readonly [number, string])[]): ReplacedRun => ({
  findings: findings.map(([line, rule]) => ({ line, path: "a.md", rule })),
  ok: true,
  tool: "old-lint",
});

test("the same findings from both tools is clean", async () => {
  const { adapter, asked } = replacing(old([1, "MD001"]), [[1, "md001"]]);
  const { exitCode, report } = await run(adapter);
  expect(exitCode).toBe(0);
  expect(report?.findings).toEqual([
    {
      adapter: "fake",
      both: 1,
      files: 2,
      replacedOnly: [],
      replaces: "old-lint",
      ropesOnly: [],
      status: "same",
      tool: "fake-tool",
    },
  ]);
  expect(asked).toEqual([["a.md", "b.md"]]);
  const plain = await run(adapter, false);
  expect(plain.output).toContain(
    "fake-tool beside old-lint: the same 1 finding on 2 files."
  );
});

test("a finding only the replaced tool reports is a difference", async () => {
  const { adapter } = replacing(old([1, "MD001"], [3, "MD009"], [3, "MD009"]), [
    [1, "MD001"],
    [3, "MD009"],
    [5, "MD030"],
  ]);
  const { exitCode, report } = await run(adapter);
  expect(exitCode).toBe(1);
  expect(report?.verdict).toBe("not-ready");
  expect(report?.findings).toMatchObject([
    {
      both: 2,
      replacedOnly: [{ line: 3, path: "a.md", rule: "MD009" }],
      ropesOnly: [{ line: 5, path: "a.md", rule: "MD030" }],
      status: "differs",
    },
  ]);
  const plain = await run(adapter, false);
  expect(plain.output).toContain(
    "  1 finding only old-lint reports:\n    a.md:3  MD009\n  1 finding only fake-tool reports:\n    a.md:5  MD030"
  );
});

test("findings only Ropes reports are additions, and no failure", async () => {
  const { adapter } = replacing(old(), [[2, "MD012"]]);
  const { exitCode, report } = await run(adapter);
  expect(exitCode).toBe(0);
  expect(report?.findings).toMatchObject([
    { both: 0, replacedOnly: [], status: "additions" },
  ]);
  expect(report?.verdict).toBe("ready-with-additions");
});

test("a replaced tool that could not be read is incomplete, and no check runs", async () => {
  const { adapter, fake } = replacing({
    ok: false,
    reason: "old-lint is not installed",
    tool: "old-lint",
  });
  const { exitCode, report } = await run(adapter);
  expect(exitCode).toBe(2);
  expect(report?.findings).toMatchObject([
    { reason: "old-lint is not installed", status: "incomplete" },
  ]);
  expect(fake.batches).toEqual([]);
  const plain = await run(adapter, false);
  expect(plain.output).toContain(
    "fake-tool beside old-lint: findings not compared: old-lint is not installed."
  );
});

test("a repository with no setup for the replaced tool has nothing to compare", async () => {
  const { adapter, fake } = replacing(null);
  const { exitCode, report } = await run(adapter);
  expect(exitCode).toBe(0);
  expect(report?.findings).toEqual([]);
  expect(fake.batches).toEqual([]);
});

test("a check of ours that did not finish is incomplete", async () => {
  const { asked } = replacing(null);
  const adapter: Adapter = {
    ...fakeAdapter({
      check: () =>
        Promise.resolve({
          findings: [],
          reason: "the tool stopped",
          status: "incomplete",
        }),
    }),
    replaces: () => Promise.resolve(old([1, "MD001"])),
  };
  const { exitCode, report } = await run(adapter);
  expect(asked).toEqual([]);
  expect(exitCode).toBe(2);
  expect(report?.findings).toMatchObject([
    { reason: "the tool stopped", status: "incomplete" },
  ]);
});
