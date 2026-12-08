import { expect, test } from "bun:test";

import type { RopesConfig } from "../src/contracts/config.ts";
import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import type { Provenance } from "../src/contracts/plan.ts";
import { idleChecks } from "../src/policy/idle.ts";
import { describeIdle } from "../src/render/idle.ts";
import { describeFake } from "./fake-adapter.ts";

const file = (key: string): Provenance => ({
  file: "ropes.toml",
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
  file: "ropes.toml",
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
      blockers: [{ setting: "include", source: file("include") }],
      example: "src/a.ts",
      files: 2,
      setting: "lint.enabled",
      tool: "fake-lint",
    },
  ]);
  expect(describeIdle(found[0] ?? fail())).toBe(
    "`lint.enabled` is on, and fake-lint has no file to check: `include` in ropes.toml leaves out all 2 files it reads, such as src/a.ts. Add them to `include` or remove `include` to cover every file the checks that are on read."
  );
});

test("exclude that removes every file of a check is reported as excluded", () => {
  const [found] = idle({
    ...lintOn,
    exclude: { source: file("exclude"), value: ["src/**"] },
  });
  expect(found?.blockers).toEqual([
    { setting: "exclude", source: file("exclude") },
  ]);
  expect(describeIdle(found ?? fail())).toEndWith(
    "such as src/a.ts. Take them out of `exclude` to run it."
  );
});

test("both filters are named when each leaves the file out", () => {
  const [found] = idle(
    {
      ...lintOn,
      exclude: { source: file("exclude"), value: ["src/**"] },
      include: { source: file("include"), value: ["README.md"] },
    },
    ["README.md", "src/a.ts"]
  );
  expect(found?.blockers.map((one) => one.setting)).toEqual([
    "include",
    "exclude",
  ]);
  expect(describeIdle(found ?? fail())).toBe(
    "`lint.enabled` is on, and fake-lint has no file to check: `include` in ropes.toml and `exclude` in ropes.toml between them leave out the one file it reads, such as src/a.ts. Add it to `include` or remove `include`, and take it out of `exclude` to run it."
  );
});

test("a file delegated for another kind of work still counts", () => {
  const [found] = idle({
    ...lintOn,
    delegates: [
      {
        domains: ["format"],
        paths: ["src/**"],
        source: { file: "ropes.toml", key: "delegates.other", kind: "file" },
        tool: "other",
      },
    ],
    include: { source: file("include"), value: ["README.md"] },
  });
  expect(found?.blockers).toEqual([
    { setting: "include", source: file("include") },
  ]);
  expect(found?.files).toBe(2);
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

test("an override that reaches no file of the kind does not make a default check asked for", () => {
  expect(
    idle({
      ...DEFAULT_CONFIG,
      file: "ropes.toml",
      include: { source: file("include"), value: ["**/*.ts"] },
      overrides: [
        {
          paths: ["docs/**"],
          settings: [
            {
              key: "markdown.enabled",
              source: file("overrides.0.markdown.enabled"),
              value: true,
            },
          ],
        },
      ],
    })
  ).toEqual([]);
});

test("a check that applies only where a package supports it is not judged", () => {
  const api = describeFake({
    enabledBy: "lint.enabled",
    extensions: [".ts"],
    id: "fake-api",
    optIn: true,
    target: { atLeast: "5.0.0", dependency: "example" },
    tool: "fake-api",
  });
  expect(
    idleChecks({
      config: {
        ...lintOn,
        include: { source: file("include"), value: ["**/*.md"] },
      },
      descriptors: [markdown, api],
      packages: [],
      present,
      root: "/",
    })
  ).toEqual([]);
});
