import { expect, test } from "bun:test";

import type { RopesConfig } from "../src/contracts/config.ts";
import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import type { Provenance } from "../src/contracts/plan.ts";
import { idleChecks } from "../src/policy/idle.ts";
import { describeIdle } from "../src/render/idle.ts";
import { describeFake } from "./fake-adapter.ts";

const file = (key: string): Provenance => ({
  file: "rope.toml",
  key,
  kind: "file",
});
const markdown = describeFake({ id: "fake-markdown", tool: "fake-md" });
const lint = describeFake({
  enabledBy: "lint.enabled",
  extensions: [".ts"],
  id: "fake-lint",
  optIn: true,
  tool: "fake-lint",
});
const text = describeFake({
  enabledBy: "editor.enabled",
  extensions: ["*"],
  id: "fake-text",
});
const descriptors = [markdown, lint, text];
const present = ["README.md", "src/a.ts", "src/b.ts"];
const lintOn: RopesConfig = {
  ...DEFAULT_CONFIG,
  file: "rope.toml",
  settings: [
    ...DEFAULT_CONFIG.settings,
    { key: "lint.enabled", source: file("lint.enabled"), value: true },
  ],
};
const idle = (config: RopesConfig, files = present) =>
  idleChecks({ config, descriptors, packages: [], present: files, root: "/" });

const fail = (): never => {
  throw new Error("expected an idle check");
};

test("a check the config switches on is idle when include leaves out its files", () => {
  const found = idle({
    ...lintOn,
    include: { source: file("include"), value: ["**/*.md"] },
  });
  expect(found).toEqual([
    {
      adapter: "fake-lint",
      example: "src/a.ts",
      files: 2,
      reason: "not-included",
      setting: "lint.enabled",
      source: file("include"),
      tool: "fake-lint",
    },
  ]);
  expect(describeIdle(found[0] ?? fail())).toBe(
    "`lint.enabled` is on, and fake-lint has no file to check: `include` in rope.toml leaves out all 2 files it reads, such as src/a.ts. Add them to `include`, or remove `include` to cover every file the checks that are on read."
  );
});

test("exclude that removes every file of a check is reported as excluded", () => {
  const [found] = idle({
    ...lintOn,
    exclude: { source: file("exclude"), value: ["src/**"] },
  });
  expect(found?.reason).toBe("excluded");
  expect(found?.source).toEqual(file("exclude"));
});

test("a check that reads at least one of its files is not idle", () => {
  expect(
    idle({
      ...lintOn,
      include: { source: file("include"), value: ["src/a.ts"] },
    })
  ).toEqual([]);
  expect(idle(lintOn)).toEqual([]);
});

test("a repository with no file of the kind has no idle check", () => {
  expect(
    idle(
      { ...lintOn, include: { source: file("include"), value: ["**/*.md"] } },
      ["README.md"]
    )
  ).toEqual([]);
});

test("a check that is on only by default is not reported", () => {
  expect(
    idle({
      ...lintOn,
      include: { source: file("include"), value: ["**/*.ts"] },
    })
  ).toEqual([]);
});
