import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter } from "../src/adapters/adapter.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fakeAdapter } from "./fake-adapter.ts";

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-allow-")));
  await mkdir(path.join(root, ".git"));
  await Bun.write(path.join(root, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(root, "a.md"), "# A\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

/** A check whose old tool records what it was allowed, and says code ran. */
const allowedAdapter = (replacedTool: string) => {
  const given: string[][] = [];
  const made: Adapter = {
    ...fakeAdapter({}),
    replacedTool,
    replaces: (_root, _paths, allowed) => {
      given.push([...allowed].toSorted());
      return Promise.resolve({
        findings: [],
        ok: true,
        ...(allowed.size === 0
          ? {}
          : { ran: [{ file: "old.config.cjs", kind: "config" as const }] }),
        tool: replacedTool,
      });
    },
  };
  return { adapter: made, given };
};

const allowedRun = async (
  adapter: Adapter,
  allowCode: readonly string[] | undefined,
  json = true
) => {
  const command = createCommands({ adapters: () => [adapter] }).compare;
  if (!command) {
    throw new Error("no compare command");
  }
  return await command({
    ...(allowCode === undefined ? {} : { allowCode }),
    cwd: root,
    json,
    paths: [],
  });
};

test("without leave, the old tool is allowed no code and the report says nothing of it", async () => {
  const { adapter, given } = allowedAdapter("old-lint");
  const response = await allowedRun(adapter, undefined);
  const report = CompareReportSchema.parse(JSON.parse(response.output ?? ""));
  expect(given).toEqual([[]]);
  expect(report.allowedCode).toBeUndefined();
  expect(report.findings[0]?.ranCode).toBeUndefined();
  const plain = await allowedRun(adapter, undefined, false);
  expect(plain.output).not.toContain("allowed to run code");
});

test("a kind is allowed for the old tool, and the report names what ran", async () => {
  const { adapter, given } = allowedAdapter("old-lint");
  const response = await allowedRun(adapter, ["config", "config"]);
  const report = CompareReportSchema.parse(JSON.parse(response.output ?? ""));
  expect(given).toEqual([["config"]]);
  expect(report.allowedCode).toEqual(["config"]);
  expect(report.findings[0]?.ranCode).toEqual([
    { file: "old.config.cjs", kind: "config" },
  ]);
  const plain = await allowedRun(adapter, ["config"], false);
  expect(plain.output).toContain(
    "This run was allowed to run code from the repository (--allow-code=config). It ran:\n    old.config.cjs  (config, for old-lint)"
  );
});

test("a tool's name allows every kind, for that tool", async () => {
  const { adapter, given } = allowedAdapter("old-lint");
  await allowedRun(adapter, ["old-lint"]);
  expect(given).toEqual([["config", "extensions"]]);
});

test("a run that was allowed code it did not need says so", async () => {
  const adapter: Adapter = {
    ...fakeAdapter({}),
    replacedTool: "old-lint",
    replaces: () =>
      Promise.resolve({ findings: [], ok: true, tool: "old-lint" }),
  };
  const plain = await allowedRun(adapter, ["extensions"], false);
  expect(plain.output).toContain(
    "(--allow-code=extensions). Nothing in it needed that."
  );
});

test("a name that is no kind and no tool, or no name at all, stops the run", async () => {
  const { adapter, given } = allowedAdapter("old-lint");
  const unknown = await allowedRun(adapter, ["other-lint"]);
  expect(unknown.exitCode).toBe(2);
  expect(unknown.error).toBe(
    "rope: --allow-code <name>... takes one or more of: config, extensions, old-lint. `other-lint` is not one of them. Every word after the flag is read as a name, so put paths before it, or after `--`."
  );
  const none = await allowedRun(adapter, []);
  expect(none.exitCode).toBe(2);
  expect(none.error).toContain("--allow-code was given no name.");
  expect(given).toEqual([]);
});
