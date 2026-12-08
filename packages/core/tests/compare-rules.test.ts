import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter } from "../src/adapters/adapter.ts";
import type { ReplacedRules } from "../src/adapters/replaced.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fakeAdapter } from "./fake-adapter.ts";

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-rules-")));
  await mkdir(path.join(root, ".git"));
  await Bun.write(path.join(root, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(root, "a.md"), "# A\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const run = async (old: ReplacedRules | null, json = true) => {
  let asked = 0;
  const adapter: Adapter = {
    ...fakeAdapter(),
    replacedRules: () => {
      asked += 1;
      return Promise.resolve(old);
    },
  };
  const command = createCommands({ adapters: () => [adapter] }).compare;
  if (!command) {
    throw new Error("no compare command");
  }
  const response = await command({ cwd: root, json, paths: [] });
  return {
    ...response,
    asked,
    report: json
      ? CompareReportSchema.parse(JSON.parse(response.output ?? ""))
      : undefined,
  };
};

const read = (
  differences: (ReplacedRules & { ok: true })["differences"],
  notes: readonly string[] = []
): ReplacedRules => ({
  differences,
  file: "old.json",
  notes,
  ok: true,
  tool: "old-lint",
});

test("rules set the same way are reported as the same", async () => {
  const { exitCode, report } = await run(read([]));
  expect(exitCode).toBe(0);
  expect(report?.rules).toEqual([
    {
      adapter: "fake",
      differences: [],
      file: "old.json",
      notes: [],
      replaces: "old-lint",
      status: "same",
      tool: "fake-tool",
    },
  ]);
  const plain = await run(read([]), false);
  expect(plain.output).toContain(
    "fake-tool beside old-lint (old.json): every rule the old config sets is set the same way."
  );
});

test("rules set differently are listed and do not fail the comparison", async () => {
  const old = read(
    [
      { kind: "state", replaced: "on", ropes: "off", rule: "MD013" },
      { kind: "state", replaced: "unstated", ropes: "off", rule: "MD041" },
      {
        kind: "option",
        option: "indent",
        replaced: 4,
        ropes: 2,
        rule: "MD007",
      },
      { kind: "option", option: "style", replaced: "atx", rule: "MD003" },
    ],
    ["`my-rule` is not a rule."]
  );
  const { exitCode, report } = await run(old);
  expect(exitCode).toBe(0);
  expect(report?.rules[0]).toMatchObject({ status: "differs" });
  expect(report?.rules[0]?.differences).toHaveLength(4);
  const plain = await run(old, false);
  expect(plain.exitCode).toBe(0);
  expect(plain.output).toContain("4 rule settings differ.");
  expect(plain.output).toContain("MD013  on for old-lint, off for fake-tool");
  expect(plain.output).toContain(
    "MD041  off for fake-tool, and old.json does not name it, so old-lint runs it if it has the rule"
  );
  expect(plain.output).toContain(
    "MD007  `indent` is 4 for old-lint and 2 for fake-tool"
  );
  expect(plain.output).toContain(
    'MD003  `style` is "atx" for old-lint and not set for fake-tool'
  );
  expect(plain.output).toContain("`my-rule` is not a rule.");
});

test("a note alone is a difference to read, and still exits clean", async () => {
  const plain = await run(read([], ["`my-rule` is not a rule."]), false);
  expect(plain.exitCode).toBe(0);
  expect(plain.output).toContain("no rule setting differs, and part of");
});

test("rules that could not be compared make the run incomplete", async () => {
  const { exitCode, report } = await run({
    ok: false,
    reason: "the config is a script",
    tool: "old-lint",
  });
  expect(exitCode).toBe(2);
  expect(report?.rules).toEqual([
    {
      adapter: "fake",
      differences: [],
      notes: [],
      reason: "the config is a script",
      replaces: "old-lint",
      status: "incomplete",
      tool: "fake-tool",
    },
  ]);
});

test("no old config leaves the report without a rules entry", async () => {
  const { exitCode, report } = await run(null);
  expect(exitCode).toBe(0);
  expect(report?.rules).toEqual([]);
});

test("a check that is handed no file is not asked for rules", async () => {
  await rm(path.join(root, "a.md"));
  const { asked, report } = await run(read([]));
  expect(asked).toBe(0);
  expect(report?.rules).toEqual([]);
});
