import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CommandRequest } from "../src/commands/command.ts";
import { createCommands } from "../src/commands/registry.ts";
import type { Skipped } from "../src/contracts/plan.ts";
import { decodePlan, WirePlanSchema } from "../src/contracts/wire.ts";
import { fixtureGit } from "./acceptance-repo.ts";
import { fakeAdapter } from "./fake-adapter.ts";

const FILES = {
  ".gitattributes": [
    "skills/** linguist-generated",
    "out/*.md linguist-generated=true",
    "skills/kept.md -linguist-generated",
    "",
  ].join("\n"),
  "docs/a.md": "# A\n",
  "out/o.md": "# O\n",
  "ropes.toml": "pilot = 0\n",
  "skills/kept.md": "# Kept\n",
  "skills/s.md": "# S\n",
};

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-gen-")));
  await Promise.all(
    Object.entries(FILES).map(([file, text]) =>
      Bun.write(path.join(root, file), text)
    )
  );
  await fixtureGit(root, "init", "--quiet");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const run = async (
  verb: "check" | "explain",
  request: Partial<CommandRequest> = {}
) => {
  const adapter = fakeAdapter();
  const command = createCommands({ adapters: () => [adapter] })[verb];
  if (!command) {
    throw new Error(`no ${verb} command`);
  }
  const response = await command({
    cwd: root,
    json: true,
    paths: [],
    ...request,
  });
  return { adapter, ...response };
};

test("a file git marks as generated is left out of a whole run", async () => {
  const { adapter, exitCode } = await run("check");
  expect(exitCode).toBe(0);
  expect(adapter.batches.flatMap((batch) => batch.paths)).toEqual([
    "docs/a.md",
    "skills/kept.md",
  ]);
});

test("explain names the mark for a generated file that is named", async () => {
  const explained = await run("explain", {
    paths: ["skills/s.md", "out/o.md", "skills/kept.md"],
  });
  const plan = decodePlan(
    WirePlanSchema.parse(JSON.parse(explained.output ?? ""))
  );
  const skipped: Skipped = {
    reason: "generated",
    source: { file: ".gitattributes", key: "linguist-generated", kind: "file" },
  };
  expect(
    plan.paths.map((entry) => [entry.path, entry.skipped, entry.steps.length])
  ).toEqual([
    ["out/o.md", skipped, 0],
    ["skills/kept.md", undefined, 1],
    ["skills/s.md", skipped, 0],
  ]);
  const plain = await run("explain", { json: false, paths: ["skills/s.md"] });
  expect(plain.output).toContain(
    "skills/s.md\n  left out: generated (.gitattributes: linguist-generated)"
  );
});

test("a file an adapter keeps is planned even when it is marked", async () => {
  await Bun.write(
    path.join(root, ".gitattributes"),
    "docs/a.md linguist-generated\n"
  );
  const adapter = fakeAdapter({ descriptor: { owns: ["docs/a.md"] } });
  const { explain } = createCommands({ adapters: () => [adapter] });
  const explained = await explain?.({ cwd: root, json: true, paths: [] });
  const plan = decodePlan(
    WirePlanSchema.parse(JSON.parse(explained?.output ?? ""))
  );
  expect(
    plan.paths.find((entry) => entry.path === "docs/a.md")?.skipped
  ).toBeUndefined();
});

test("a checkout above the workspace does not mark its files", async () => {
  await Bun.write(path.join(root, ".gitattributes"), "** linguist-generated\n");
  const inner = path.join(root, "inner");
  await mkdir(path.join(inner, ".jj"), { recursive: true });
  await Bun.write(path.join(inner, "ropes.toml"), "pilot = 0\n");
  await Bun.write(path.join(inner, "a.md"), "# A\n");
  const explained = await run("explain", { cwd: inner, paths: ["a.md"] });
  const plan = decodePlan(
    WirePlanSchema.parse(JSON.parse(explained.output ?? ""))
  );
  expect(plan.paths.map((entry) => [entry.path, entry.skipped])).toEqual([
    ["a.md", undefined],
  ]);
});
