import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { inspect } from "../src/index.ts";

const cli = path.resolve(import.meta.dir, "../src/cli.ts");

test("inspects a controlled repository without changing its files or loading config code", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-cli-"));
  const source = "// @ts-ignore\nconst value = 1;\n";
  await writeFile(path.join(root, "source.ts"), source);
  await writeFile(
    path.join(root, "oxlint.config.ts"),
    'throw new Error("must never run");'
  );
  const child = Bun.spawnSync([process.execPath, cli, root, "--json"]);
  expect(child.exitCode).toBe(1);
  const output: unknown = JSON.parse(child.stdout.toString());
  expect(output).toMatchObject({
    findings: [{ line: 1, path: "source.ts" }],
    outcome: "findings",
  });
  expect(await readFile(path.join(root, "source.ts"), "utf-8")).toBe(source);
});

test("reports empty coverage and skips dependency directories and symbolic links", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-empty-"));
  await mkdir(path.join(root, "node_modules"));
  await writeFile(
    path.join(root, "node_modules", "ignored.ts"),
    "// @ts-ignore\n"
  );
  await symlink(path.join(root, "node_modules"), path.join(root, "linked"));
  const report = await inspect(root);
  expect(report.outcome).toBe("clean");
  expect(report.coverage.filesRead).toBe(0);
  expect(report.coverage.skipped).toEqual(["linked", "node_modules"]);
});

test("returns incomplete for unreadable roots and rejects unknown arguments", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-invalid-"));
  const missing = await inspect(path.join(root, "missing"));
  expect(missing.outcome).toBe("incomplete");
  expect(missing.errors).toHaveLength(1);
  const child = Bun.spawnSync([process.execPath, cli, "--unknown"]);
  expect(child.exitCode).toBe(2);
});

test("distinguishes missing declared rule folders from empty folders", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-folders-"));
  await writeFile(path.join(root, "sgconfig.yml"), "ruleDirs: [rules]\n");
  const missing = await inspect(root);
  expect(missing.outcome).toBe("incomplete");
  expect(missing.errors).toHaveLength(1);
  await mkdir(path.join(root, "rules"));
  const empty = await inspect(root);
  expect(empty.outcome).toBe("clean");
  expect(empty.coverage.rules).toHaveLength(0);
});

test("ends the summary with the count of findings, said once", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-summary-"));
  await writeFile(
    path.join(root, "source.ts"),
    "// @ts-ignore\nconst a = 1;\n"
  );
  const one = Bun.spawnSync([process.execPath, cli, root]);
  expect(one.stdout.toString()).toContain("inspected; 1 finding.\n");
  const missing = Bun.spawnSync([
    process.execPath,
    cli,
    path.join(root, "missing"),
  ]);
  expect(missing.exitCode).toBe(2);
  expect(missing.stdout.toString()).toContain(
    "inspected; 0 findings; incomplete.\n"
  );
});
