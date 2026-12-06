import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { filesUnder } from "../src/commands/files.ts";
import { fixtureGit } from "./acceptance-repo.ts";

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-files-")));
  await Promise.all(
    [
      "docs/a.md",
      "node_modules/pkg/readme.md",
      "packages/app/node_modules/dep/index.ts",
      "packages/app/src/a.ts",
      "vendor/node_modules/kept/index.ts",
    ].map((file) => Bun.write(path.join(root, file), "x\n"))
  );
  await fixtureGit(root, "init", "--quiet");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

test("installed packages are left out though no ignore rule covers them, and committed ones stay", async () => {
  await fixtureGit(root, "add", "--", "vendor/node_modules/kept/index.ts");
  const where = { root, vcsRoot: root };
  expect(await filesUnder(where, "")).toEqual([
    "docs/a.md",
    "packages/app/src/a.ts",
    "vendor/node_modules/kept/index.ts",
  ]);
  expect(await filesUnder(where, "packages/app")).toEqual([
    "packages/app/src/a.ts",
  ]);
});
