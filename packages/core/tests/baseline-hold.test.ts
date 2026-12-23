import { expect, test } from "bun:test";

import { BASELINE_FILE } from "../src/contracts/baseline.ts";
import type { Recorded } from "../src/contracts/baseline.ts";
import type { Finding } from "../src/contracts/finding.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import type { Plan } from "../src/contracts/plan.ts";
import { outcomeOf } from "../src/contracts/result.ts";
import type { StepResult } from "../src/contracts/result.ts";
import { hold } from "../src/runner/baseline.ts";

const finding = (rule: string, extra: Partial<Finding> = {}): Finding => ({
  fixable: false,
  message: "bad",
  path: "a.md",
  range: { start: { column: 1, line: 1 } },
  rule,
  severity: "error",
  source: "fake",
  ...extra,
});

const planWith = (recorded?: Recorded): Plan => ({
  ...(recorded === undefined
    ? {}
    : { baseline: { file: BASELINE_FILE, sha256: "0" } }),
  batches: [],
  paths: [
    {
      ...(recorded === undefined ? {} : { baseline: recorded }),
      package: ".",
      path: "a.md",
      policy: [],
      steps: [
        {
          adapter: "fake",
          tool: "fake-tool",
          versionRange: "*",
          writes: false,
        },
      ],
    },
  ],
  root: "/repo",
  schemaVersion: SCHEMA_VERSION,
  selection: { kind: "workspace" },
});

const ran = (
  findings: Finding[],
  status: StepResult["status"] = "findings"
): StepResult[] => [{ adapter: "fake", findings, path: "a.md", status }];

const HELD: Finding["enforcement"] = {
  level: "advisory",
  source: { file: BASELINE_FILE, key: "fake/rule", kind: "file" },
};

test("without a record nothing changes and there is no summary", () => {
  const steps = ran([finding("rule")]);
  expect(hold(planWith(), steps)).toEqual({ steps });
});

test("findings at or under the count are advisory and the run is clean", () => {
  const held = hold(
    planWith({ "fake/rule": 2 }),
    ran([finding("rule"), finding("rule")])
  );
  expect(held.steps[0]?.findings.map((found) => found.enforcement)).toEqual([
    HELD,
    HELD,
  ]);
  expect(held.summary).toEqual({ fixed: 0, held: 2, over: [] });
  expect(outcomeOf(held.steps)).toBe("clean");
});

test("one finding over the count leaves every finding of the rule blocking", () => {
  const held = hold(
    planWith({ "fake/rule": 1 }),
    ran([finding("rule"), finding("rule"), finding("other")])
  );
  expect(
    held.steps[0]?.findings.every((found) => found.enforcement === undefined)
  ).toBe(true);
  expect(held.summary).toEqual({
    fixed: 0,
    held: 0,
    over: [{ found: 2, path: "a.md", recorded: 1, rule: "fake/rule" }],
  });
  expect(outcomeOf(held.steps)).toBe("findings");
});

test("fewer findings than recorded are held and the rest count as fixed", () => {
  const held = hold(planWith({ "fake/rule": 3 }), ran([finding("rule")]));
  expect(held.summary).toEqual({ fixed: 2, held: 1, over: [] });
});

test("a check that did not complete says nothing about what is fixed", () => {
  const held = hold(planWith({ "fake/rule": 3 }), ran([], "incomplete"));
  expect(held.summary).toEqual({ fixed: 0, held: 0, over: [] });
  expect(outcomeOf(held.steps)).toBe("incomplete");
});

test("a rule the config holds at advisory keeps its own source", () => {
  const setting = {
    level: "advisory" as const,
    source: { kind: "default" as const },
  };
  const held = hold(
    planWith({ "fake/rule": 1 }),
    ran([finding("rule", { enforcement: setting })])
  );
  expect(held.steps[0]?.findings[0]?.enforcement).toEqual(setting);
  expect(held.summary).toEqual({ fixed: 0, held: 0, over: [] });
});

test("a file the tool could not read blocks whatever the record says", () => {
  const held = hold(planWith({ "fake/syntax": 1 }), ran([finding("syntax")]));
  expect(held.steps[0]?.findings[0]?.enforcement).toBeUndefined();
  expect(outcomeOf(held.steps)).toBe("findings");
});

test("a record for another file or another tool holds nothing here", () => {
  const held = hold(
    planWith({ "other/rule": 1 }),
    ran([finding("rule", { path: "b.md" }), finding("rule")])
  );
  expect(
    held.steps[0]?.findings.every((found) => found.enforcement === undefined)
  ).toBe(true);
});

test("a tool that could not read the file says nothing about what is fixed", () => {
  const held = hold(
    planWith({ "fake/rule": 2 }),
    ran([finding("syntax"), finding("rule")])
  );
  expect(held.summary).toEqual({ fixed: 0, held: 1, over: [] });
  expect(outcomeOf(held.steps)).toBe("findings");
});

test("a shipped rule that is off is not counted as fixed", () => {
  const pack = {
    about: "a pack",
    adapter: "fake",
    name: "pack",
    relevant: [],
    rules: [{ id: "rule" }],
  };
  const plan = (off: boolean): Plan => ({
    ...planWith({ "fake/rule": 2 }),
    batches: [
      {
        adapter: "fake",
        package: ".",
        paths: ["a.md"],
        rules: off ? [] : ["rule"],
        tool: "fake-tool",
        versionRange: "*",
        writes: false,
      },
    ],
    rules: [pack],
  });
  expect(hold(plan(true), ran([])).summary?.fixed).toBe(0);
  expect(hold(plan(false), ran([])).summary?.fixed).toBe(2);
});

test("each project keeps its own count of the same rule on one file", () => {
  const core = "packages/core/tsconfig.json";
  const store = "packages/store/tsconfig.json";
  const plan: Plan = {
    baseline: { file: BASELINE_FILE, sha256: "0" },
    batches: [],
    paths: [
      {
        baseline: {
          [`fake/rule (${core})`]: 1,
          [`fake/rule (${store})`]: 1,
        },
        package: ".",
        path: "a.md",
        policy: [],
        steps: [
          {
            adapter: "fake",
            project: core,
            tool: "fake-tool",
            versionRange: "*",
            writes: false,
          },
          {
            adapter: "fake",
            project: store,
            tool: "fake-tool",
            versionRange: "*",
            writes: false,
          },
        ],
      },
    ],
    root: "/repo",
    schemaVersion: SCHEMA_VERSION,
    selection: { kind: "workspace" },
  };
  const held = hold(plan, [
    {
      adapter: "fake",
      findings: [finding("rule")],
      path: "a.md",
      project: core,
      status: "findings",
    },
    {
      adapter: "fake",
      findings: [finding("rule")],
      path: "a.md",
      project: store,
      status: "findings",
    },
  ]);
  expect(held.summary).toEqual({ fixed: 0, held: 2, over: [] });
  expect(outcomeOf(held.steps)).toBe("clean");
  const swapped = hold(plan, [
    {
      adapter: "fake",
      findings: [],
      path: "a.md",
      project: core,
      status: "passed",
    },
    {
      adapter: "fake",
      findings: [finding("rule"), finding("rule")],
      path: "a.md",
      project: store,
      status: "findings",
    },
  ]);
  expect(swapped.summary?.over).toEqual([
    {
      found: 2,
      path: "a.md",
      recorded: 1,
      rule: `fake/rule (${store})`,
    },
  ]);
  expect(outcomeOf(swapped.steps)).toBe("findings");
});
