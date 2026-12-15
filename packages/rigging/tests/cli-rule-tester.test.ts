import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { fixtureFiles } from "./javascript-fixture.ts";

const cli = path.resolve(import.meta.dir, "../src/cli.ts");

test("text reports escape terminal controls in RuleTester filenames", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-terminal-"));
  const files = fixtureFiles();
  const controls =
    process.platform === "win32" ? "\u200B" : "\u001B[2J\u009B\n";
  if (process.platform === "win32") {
    console.warn(
      "Windows filenames cannot contain C0 controls; checking an allowed Unicode format control instead"
    );
  }
  files.push({
    content:
      'import { RuleTester } from "oxlint/plugins-dev"; import rule from "../label.mjs"; const tester = new RuleTester({}); tester.run("label", rule, {valid:["valid"],invalid:[{code:"invalid",errors:1}]});',
    path: `packages/ui/oxlint/tests/label${controls}.js`,
  });
  await Promise.all(
    files.map(async (file) => {
      const destination = path.join(root, file.path);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, file.content);
    })
  );
  const child = Bun.spawnSync([process.execPath, cli, root]);
  expect(child.exitCode).toBe(0);
  const output = child.stdout.toString();
  if (process.platform === "win32") {
    expect(output).toContain("\\u{200b}");
  } else {
    expect(output).toContain("\\u{1b}");
    expect(output).toContain("\\u{9b}");
    expect(output).toContain("\\u{a}");
  }
  expect(output).not.toContain("\u001B");
  expect(output).not.toContain("\u009B");
  expect(output).not.toContain("\u200B");
});
