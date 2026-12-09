import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { proposes } from "../src/adapters/proposal.ts";

const PRESET = ".ropes/generated/presets/oxlint.ts";
const source = proposes({
  id: "lint-offer",
  own: ["oxlint.config.ts", ".oxlintrc.json"],
  preset: {
    builds: (text) =>
      Promise.resolve(/^import .*presets\/oxlint\.ts/mu.test(text)),
    path: PRESET,
    root: "oxlint.config.ts",
  },
  runs: "lint",
  signs: ["tsconfig.json"],
  table: "lint",
});

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "rope-offer-")));
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const offer = async (files: Record<string, string>) => {
  await Promise.all(
    Object.entries(files).map(([name, text]) =>
      Bun.write(path.join(root, name), text)
    )
  );
  return (await source.inherits?.(root)) ?? null;
};

test("a repository with nothing for the check is offered nothing", async () => {
  expect(await offer({ "README.md": "# Guide\n" })).toBeNull();
});

test("a sign with no config of the tool's own is offered the preset", async () => {
  const found = await offer({ "tsconfig.json": "{}\n" });
  expect(found?.from).toBe("tsconfig.json");
  expect(found?.keeps).toEqual([PRESET, "oxlint.config.ts"]);
  expect(found?.tables).toEqual([
    "# tsconfig.json is here and lint has no config, so Ropes runs it with the shared preset.",
    "[lint]",
    "enabled = true",
    "preset = true",
    "",
  ]);
});

test("a config of the tool's own is kept as it stands", async () => {
  const found = await offer({
    ".oxlintrc.json": "{}\n",
    "tsconfig.json": "{}\n",
  });
  expect(found?.from).toBe(".oxlintrc.json");
  expect(found?.keeps).toBeUndefined();
  expect(found?.tables?.slice(1)).toEqual(["[lint]", "enabled = true", ""]);
  expect(found?.tables?.[0]).toContain("with it as it stands");
});

test("a config that already builds on the kept preset keeps the preset", async () => {
  const found = await offer({
    "oxlint.config.ts": `import preset from "./${PRESET}";\nexport default preset;\n`,
  });
  expect(found?.keeps).toEqual([PRESET, "oxlint.config.ts"]);
  expect(found?.tables).toContain("preset = true");
});

test("a config that only mentions the kept preset is kept as it stands", async () => {
  const found = await offer({
    "oxlint.config.ts": `// Not using ./${PRESET} here.\nexport default {};\n`,
  });
  expect(found?.keeps).toBeUndefined();
  expect(found?.tables).not.toContain("preset = true");
});

test("only the config the preset's own check reads can build on it", async () => {
  const found = await offer({
    ".oxlintrc.json": `{ "extends": ["./${PRESET}"] }\n`,
  });
  expect(found?.keeps).toBeUndefined();
});

test("an offer names the setting it switches on", async () => {
  const found = await offer({ "tsconfig.json": "{}\n" });
  expect(found?.enables).toEqual(["lint.enabled"]);
});

test("an offer chooses no files, so the default selection stands", async () => {
  const found = await offer({ "tsconfig.json": "{}\n" });
  expect(found).toMatchObject({ exclude: [], include: [], notes: [] });
});
