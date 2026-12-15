import { expect, test } from "bun:test";

import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import type { RopesConfig } from "../src/contracts/config.ts";
import { resolvePlan } from "../src/policy/resolve.ts";
import { describeFake } from "./fake-adapter.ts";

const paths = ["src/a.ts", "data.json", "tools/legacy.ts"];
const compiler = describeFake({
  enabledBy: "typescript.enabled",
  extensions: [".ts"],
  id: "fake-compiler",
  tool: "fake",
});
const editor = describeFake({
  enabledBy: "editor.check",
  extensions: ["*"],
  fallbackFormat: true,
  id: "fake-editor",
  tool: "fake",
});
const config: RopesConfig = {
  ...DEFAULT_CONFIG,
  settings: ["typescript.enabled", "editor.check"].map((key) => ({
    key,
    source: { kind: "default" },
    value: true,
  })),
};
const plan = (project: boolean, policy = config, extra = false) =>
  resolvePlan({
    config: policy,
    descriptors: [
      {
        ...compiler,
        ...(project
          ? {
              project: {
                file: "tsconfig.json",
                inputs: new Set(paths.slice(0, 2)),
              },
              unit: "workspace" as const,
            }
          : {}),
      },
      editor,
      ...(extra
        ? [
            describeFake({
              extensions: [".json"],
              id: "fake-json",
              tool: "fake",
            }),
          ]
        : []),
    ],
    packages: [],
    paths,
    present: paths,
    root: "/repo",
    selection: { kind: "workspace" },
  });
const assigned = (
  project: boolean,
  adapter: string,
  policy = config,
  extra = false
) =>
  plan(project, policy, extra)
    .paths.filter((path) => path.steps.some((step) => step.adapter === adapter))
    .map((path) => path.path);

test("project membership preserves the editor's default coverage", () => {
  expect(assigned(false, "fake-editor")).toEqual([
    "src/a.ts",
    "tools/legacy.ts",
  ]);
  expect(assigned(true, "fake-editor")).toEqual(assigned(false, "fake-editor"));
  expect(assigned(true, "fake-compiler")).toEqual(["data.json", "src/a.ts"]);
});

test("explicit includes and another check can select JSON for the editor", () => {
  const stated: RopesConfig = {
    ...config,
    include: {
      source: { file: "ropes.toml", key: "include", kind: "file" },
      value: ["**"],
    },
  };
  expect(assigned(true, "fake-editor", stated)).toEqual([...paths].toSorted());
  expect(assigned(true, "fake-editor", config, true)).toEqual(
    [...paths].toSorted()
  );
});

test("explicit omission still removes a project input", () => {
  const selected: RopesConfig = {
    ...config,
    include: {
      source: { file: "ropes.toml", key: "include", kind: "file" },
      value: ["**/*.ts"],
    },
  };
  expect(assigned(true, "fake-compiler", selected)).toEqual(["src/a.ts"]);
  const excluded: RopesConfig = {
    ...config,
    exclude: {
      source: { file: "ropes.toml", key: "exclude", kind: "file" },
      value: ["data.json"],
    },
  };
  expect(assigned(true, "fake-compiler", excluded)).toEqual(["src/a.ts"]);
});
