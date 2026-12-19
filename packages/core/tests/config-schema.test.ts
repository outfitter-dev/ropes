import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { taploAdapter } from "../src/adapters/taplo/adapter.ts";
import { ropesSchema } from "../src/commands/schema.ts";
import { parseConfigTable } from "../src/config/parse.ts";
import { configJsonSchema } from "../src/config/schema.ts";
import { checkOne } from "./one-file.ts";

const PUBLISHED = path.resolve(import.meta.dir, "../schemas/ropes.schema.json");
const ORIGIN = { file: "ropes.toml", prefix: "" };

test("the published schema is the one the loader's definition gives", async () => {
  const published: unknown = await Bun.file(PUBLISHED).json();
  expect(published).toEqual(configJsonSchema());
  expect(published).toEqual(ropesSchema("config"));
  expect(published).toMatchObject({ title: "ropes.toml" });
});

test("the schema refuses a key the loader refuses", () => {
  expect(configJsonSchema()).toMatchObject({
    $schema: "http://json-schema.org/draft-07/schema#",
    additionalProperties: false,
    properties: { pilot: { const: 0 } },
    required: ["pilot"],
  });
  expect(parseConfigTable({ nope: 1, pilot: 0 }, ORIGIN).ok).toBe(false);
});

const lint = async (text: string): Promise<{ code: number; said: string }> => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-tp-")));
  try {
    await Bun.write(path.join(root, "ropes.toml"), text);
    await Bun.write(
      path.join(root, ".taplo.toml"),
      await Bun.file(new URL("../../../.taplo.toml", import.meta.url)).text()
    );
    await Bun.write(
      path.join(root, "packages/core/schemas/ropes.schema.json"),
      await Bun.file(PUBLISHED).text()
    );
    const outcome = await checkOne(taploAdapter(), {
      path: "ropes.toml",
      root,
    });
    const said =
      outcome.status === "incomplete"
        ? (outcome.reason ?? "")
        : outcome.findings.map((finding) => finding.message).join("\n");
    let code = 2;
    if (outcome.status === "passed") {
      code = 0;
    } else if (outcome.status === "findings") {
      code = 1;
    }
    return { code, said };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("Taplo resolves the repository schema binding and flags an unknown key", async () => {
  if (Bun.which("taplo") === null) {
    console.warn("skipped: taplo is not on PATH, so the schema was not tried");
    return;
  }
  const good = await lint("pilot = 0\n\n[markdown]\nenabled = true\n");
  expect(good.code).toBe(0);
  const bad = await lint("pilot = 0\nnope = 1\n");
  expect(bad.code).toBe(1);
  expect(bad.said).toContain("'nope' was unexpected");
});

const ruleFolder = (folder: string): string =>
  `pilot = 0\n[rules]\nlocal = [${JSON.stringify(folder)}]\n`;

test("Taplo and the loader enforce the same local rule folder boundary", async () => {
  if (Bun.which("taplo") === null) {
    console.warn("skipped: taplo is not on PATH, so the schema was not tried");
    return;
  }
  const good = "tooling/..rules";
  const bad = "tooling/../shared-rules";
  const [inside, outside] = await Promise.all([
    lint(ruleFolder(good)),
    lint(ruleFolder(bad)),
  ]);
  expect(
    parseConfigTable({ pilot: 0, rules: { local: [good] } }, ORIGIN).ok
  ).toBe(true);
  expect(
    parseConfigTable({ pilot: 0, rules: { local: [bad] } }, ORIGIN).ok
  ).toBe(false);
  expect(inside.code).toBe(0);
  expect(outside.code).toBe(1);
  expect(outside.said).toContain("does not match");
});

test("delegated config paths reject control characters and parent traversal in both validators", async () => {
  if (Bun.which("taplo") === null) {
    console.warn("skipped: taplo is not on PATH, so the schema was not tried");
    return;
  }
  for (const file of [
    "configs/tool.json",
    "nested\n/../.editorconfig",
    "nested\r/file.json",
    "nested\t/file.json",
  ]) {
    const text = `pilot = 0\n[delegates.other]\npaths = ["src/**"]\nconfig = [${JSON.stringify(file)}]\n`;
    const valid = file === "configs/tool.json";
    expect(parseConfigTable(Bun.TOML.parse(text), ORIGIN).ok).toBe(valid);
    const checked = await lint(text);
    expect(checked.code).toBe(valid ? 0 : 1);
  }
});

test("Taplo and the loader require exact entry files for named comparison grants", async () => {
  if (Bun.which("taplo") === null) {
    console.warn("skipped: taplo is not on PATH, so the schema was not tried");
    return;
  }
  for (const file of [
    "rules/reviewed.cjs",
    "../outside.cjs",
    "rules/*.cjs",
    "rules/name:stream",
  ]) {
    const text = `pilot = 0\n[compare.allow-code.docs.markdownlint]\nextensions = [${JSON.stringify(file)}]\n`;
    const valid = file === "rules/reviewed.cjs";
    expect(parseConfigTable(Bun.TOML.parse(text), ORIGIN).ok).toBe(valid);
    const checked = await lint(text);
    expect(checked.code).toBe(valid ? 0 : 1);
  }
});
