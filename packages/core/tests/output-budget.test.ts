import { expect, test } from "bun:test";

import type { Finding } from "../src/contracts/finding.ts";
import {
  parsePlan,
  parseResult,
  parseSummary,
} from "../src/contracts/parse.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import type { Plan, PlannedPath } from "../src/contracts/plan.ts";
import { exitCodeOf, outcomeOf } from "../src/contracts/result.ts";
import type { Result, StepResult } from "../src/contracts/result.ts";
import { SUMMARY_SCHEMA_VERSION } from "../src/contracts/summary.ts";
import { encodePlan, encodeResult } from "../src/contracts/wire.ts";
import { renderHuman } from "../src/render/human.ts";
import {
  renderJson,
  renderPlanJson,
  renderSummaryJson,
} from "../src/render/json.ts";
import { renderPlan } from "../src/render/plan.ts";

const makeFinding = (
  path: string,
  line: number,
  rule = "no-console",
  advisory = false
): Finding => ({
  ...(advisory
    ? {
        enforcement: {
          level: "advisory" as const,
          source: { kind: "default" as const },
        },
      }
    : {}),
  fixable: false,
  message: `Problem at line ${line}`,
  path,
  range: { start: { column: 1, line } },
  rule,
  severity: "error",
  source: "fake",
});

const sharedPlan = (fileCount: number): Plan => {
  const step = {
    adapter: "fake",
    tool: "fake",
    versionRange: ">=1.0.0",
    writes: false,
  } as const;
  const policy = [
    { key: "lint.enabled", source: { kind: "default" as const }, value: true },
  ];
  const files = Array.from(
    { length: fileCount },
    (_, index) => `src/f${index}.ts`
  );
  const paths: PlannedPath[] = files.map((file) => ({
    package: ".",
    path: file,
    policy,
    steps: [step],
  }));
  return {
    batches: [{ ...step, package: ".", paths: files }],
    paths,
    root: "/repo",
    schemaVersion: SCHEMA_VERSION,
    selection: { kind: "workspace" },
  };
};

test("wire schema 9 deduplicates plan profiles and summarizes clean passed batches losslessly", () => {
  const plan = sharedPlan(50);
  const steps: StepResult[] = plan.paths.map((entry) => ({
    adapter: "fake",
    findings: [],
    path: entry.path,
    status: "passed",
  }));
  const result: Result = {
    outcome: outcomeOf(steps),
    plan,
    schemaVersion: SCHEMA_VERSION,
    steps,
  };

  const wirePlan = encodePlan(plan);
  expect(wirePlan.policies).toHaveLength(1);
  expect(wirePlan.stepProfiles).toHaveLength(1);
  expect(wirePlan.profiles).toHaveLength(1);
  expect(parsePlan(JSON.parse(renderPlanJson(plan)))).toEqual({
    ok: true,
    value: plan,
  });

  const wireResult = encodeResult(result);
  expect(wireResult.steps).toEqual([]);
  expect(wireResult.passed).toEqual([{ batch: 0 }]);
  expect(parseResult(JSON.parse(renderJson(result)))).toEqual({
    ok: true,
    value: result,
  });
  expect(exitCodeOf(result)).toBe(0);
});

test("wire schema 9 preserves partial passed batches and rejects invalid references", () => {
  const plan = sharedPlan(3);
  const steps: StepResult[] = [
    { adapter: "fake", findings: [], path: "src/f0.ts", status: "passed" },
    {
      adapter: "fake",
      findings: [makeFinding("src/f1.ts", 2)],
      path: "src/f1.ts",
      status: "findings",
    },
    { adapter: "fake", findings: [], path: "src/f2.ts", status: "passed" },
  ];
  const result: Result = {
    outcome: outcomeOf(steps),
    plan,
    schemaVersion: SCHEMA_VERSION,
    steps,
  };
  const wire = encodeResult(result);
  expect(wire.passed).toEqual([
    { batch: 0, paths: ["src/f0.ts", "src/f2.ts"] },
  ]);
  expect(wire.steps).toHaveLength(1);
  expect(parseResult(JSON.parse(renderJson(result)))).toEqual({
    ok: true,
    value: result,
  });

  // Out-of-range batch index is rejected.
  expect(parseResult({ ...wire, passed: [{ batch: 99 }] }).ok).toBe(false);
  // Duplicate step evidence between passed and steps is rejected.
  expect(
    parseResult({ ...wire, passed: [{ batch: 0, paths: ["src/f1.ts"] }] }).ok
  ).toBe(false);
  // Out-of-range profile index is rejected.
  expect(
    parsePlan({
      ...wire.plan,
      paths: [{ path: "src/f0.ts", profile: 42 }],
    }).ok
  ).toBe(false);
});

test("CheckSummarySchema distinguishes blocking, advisory, incomplete, delegated, and omitted work", () => {
  const plan = sharedPlan(8);
  const withDelegated: Plan = {
    ...plan,
    paths: [
      ...plan.paths,
      {
        delegated: [
          {
            domains: ["lint"],
            source: {
              file: "ropes.toml",
              key: "delegates.external",
              kind: "file",
            },
            tool: "external",
          },
        ],
        package: ".",
        path: ".github/workflows/ci.yml",
        policy: [],
        steps: [],
      },
    ],
  };
  const steps: StepResult[] = [
    {
      adapter: "fake",
      findings: Array.from({ length: 7 }, (_, i) =>
        makeFinding("src/f0.ts", i + 1, "rule-block", false)
      ),
      path: "src/f0.ts",
      status: "findings",
    },
    {
      adapter: "fake",
      findings: [makeFinding("src/f1.ts", 1, "rule-adv", true)],
      path: "src/f1.ts",
      status: "findings",
    },
    {
      adapter: "fake",
      findings: [],
      path: "src/f2.ts",
      reason: "tool unavailable",
      status: "incomplete",
    },
  ];
  const result: Result = {
    outcome: outcomeOf(steps),
    plan: withDelegated,
    schemaVersion: SCHEMA_VERSION,
    steps,
  };
  const raw = renderSummaryJson(result);
  expect(raw.length).toBeLessThan(5000);
  const parsed = parseSummary(JSON.parse(raw));
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.value.schemaVersion).toBe(SUMMARY_SCHEMA_VERSION);
    expect(parsed.value.outcome).toBe("incomplete");
    expect(parsed.value.blocking.count).toBe(7);
    expect(parsed.value.blocking.rules[0]?.sample).toHaveLength(3);
    expect(parsed.value.omitted.blockingFindings).toBe(4);
    expect(parsed.value.advisory.count).toBe(1);
    expect(parsed.value.incomplete[0]?.count).toBe(1);
    expect(parsed.value.delegated[0]?.tool).toBe("external");
  }
  expect(parseSummary({ ...JSON.parse(raw), schemaVersion: 99 })).toEqual({
    error: { found: 99, kind: "unknown-version" },
    ok: false,
  });
});

test("default text check collapses delegated paths and caps repetitive findings unless verbose", () => {
  const plan = sharedPlan(1);
  const delegatedPaths: PlannedPath[] = ["a.yml", "b.yml", "c.yml"].map(
    (file) => ({
      delegated: [
        {
          domains: ["lint"],
          source: { file: "ropes.toml", key: "delegates.ext", kind: "file" },
          tool: "ext",
        },
      ],
      package: ".",
      path: file,
      policy: [],
      steps: [],
    })
  );
  const cleanResult: Result = {
    outcome: "clean",
    plan: { ...plan, paths: [...plan.paths, ...delegatedPaths] },
    schemaVersion: SCHEMA_VERSION,
    steps: [
      { adapter: "fake", findings: [], path: "src/f0.ts", status: "passed" },
    ],
  };
  const cleanText = renderHuman(cleanResult);
  const nonBlank = cleanText.split("\n").filter((line) => line.trim() !== "");
  expect(nonBlank.length).toBeLessThanOrEqual(3);
  expect(cleanText).toContain("3 paths delegated to ext, not run by Ropes");

  const verboseClean = renderHuman(cleanResult, { verbose: true });
  expect(verboseClean).toContain("a.yml\n  delegated to ext");
  expect(verboseClean).toContain("c.yml\n  delegated to ext");

  const noisyResult: Result = {
    outcome: "findings",
    plan,
    schemaVersion: SCHEMA_VERSION,
    steps: [
      {
        adapter: "fake",
        findings: Array.from({ length: 8 }, (_, i) =>
          makeFinding("src/f0.ts", i + 1, "noisy-rule")
        ),
        path: "src/f0.ts",
        status: "findings",
      },
    ],
  };
  const compact = renderHuman(noisyResult);
  expect(compact).toContain(
    "3 more findings of noisy-rule [fake] (blocking) omitted"
  );
  const full = renderHuman(noisyResult, { verbose: true });
  expect(full).not.toContain("omitted");
  expect(full).toContain("8:1  error  noisy-rule");
});

test("default text explain groups identical workspace profiles and keeps explicit/verbose detail", () => {
  const plan = sharedPlan(5);
  const grouped = renderPlan(plan, { configFile: "ropes.toml", tools: [] });
  expect(grouped).toContain(
    "5 files (e.g. src/f0.ts, src/f1.ts, src/f2.ts, ...)"
  );
  expect(grouped).toContain("Grouped by policy profile");

  const verbose = renderPlan(
    plan,
    { configFile: "ropes.toml", tools: [] },
    { verbose: true }
  );
  expect(verbose).toContain("src/f4.ts");
  expect(verbose).not.toContain("Grouped by policy profile");

  const explicit = renderPlan(
    {
      ...plan,
      selection: { kind: "paths", paths: ["src/f0.ts", "src/f1.ts"] },
    },
    { configFile: "ropes.toml", tools: [] }
  );
  expect(explicit).not.toContain("Grouped by policy profile");
});

const projectStep = (project: string): StepResult => ({
  adapter: "fake",
  findings: Array.from({ length: 8 }, (_, i) =>
    makeFinding("src/f0.ts", i + 1, "noisy-rule")
  ),
  path: "src/f0.ts",
  project,
  status: "findings",
});

test("each project keeps its own finding quota in compact text", () => {
  const text = renderHuman({
    outcome: "findings",
    plan: sharedPlan(1),
    schemaVersion: SCHEMA_VERSION,
    steps: [projectStep("a/tsconfig.json"), projectStep("b/tsconfig.json")],
  });
  expect(text).toContain("[fake (a/tsconfig.json)]");
  expect(text).toContain("[fake (b/tsconfig.json)]");
  expect(text).toContain(
    "3 more findings of noisy-rule [fake (b/tsconfig.json)] (blocking) omitted"
  );
});
