import { expect, test } from "bun:test";

import { parseResult, parseSummary } from "../src/contracts/parse.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import type { Result } from "../src/contracts/result.ts";
import { summarizeResult } from "../src/contracts/summary.ts";
import { renderHuman } from "../src/render/human.ts";
import { renderJson } from "../src/render/json.ts";

const outcomeFor = (steps: Result["steps"]): Result["outcome"] => {
  if (steps.some((step) => step.status === "incomplete")) {
    return "incomplete";
  }
  if (
    steps.some((step) =>
      step.findings.some((f) => f.enforcement?.level !== "advisory")
    )
  ) {
    return "findings";
  }
  return "clean";
};

const makeResult = (steps: Result["steps"]): Result => ({
  outcome: outcomeFor(steps),
  plan: {
    batches: [
      {
        adapter: "bun-fmt",
        package: ".",
        paths: [".prettierrc.json"],
        tool: "bun",
        versionRange: "*",
        writes: true,
      },
    ],
    paths: [
      {
        package: ".",
        path: ".prettierrc.json",
        policy: [],
        steps: [
          { adapter: "bun-fmt", tool: "bun", versionRange: "*", writes: true },
        ],
      },
    ],
    root: "/repo",
    schemaVersion: SCHEMA_VERSION,
    selection: { kind: "workspace" },
  },
  schemaVersion: SCHEMA_VERSION,
  steps,
});

test("schema 8 wire JSON round-trips a passed step alongside a shared-settings finding on the same adapter and path", () => {
  const result = makeResult([
    {
      adapter: "bun-fmt",
      findings: [],
      path: ".prettierrc.json",
      status: "passed",
    },
    {
      adapter: "bun-fmt",
      findings: [
        {
          fixable: false,
          message: "line_width differs",
          path: ".prettierrc.json",
          range: { start: { column: 1, line: 1 } },
          rule: "shared-fact/line_width",
          severity: "error",
          source: "bun-fmt",
        },
      ],
      path: ".prettierrc.json",
      status: "findings",
    },
  ]);

  const json = renderJson(result);
  const parsed = parseResult(JSON.parse(json));
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.value.steps).toEqual(result.steps);
  }
});

test("human renderer prioritizes blocking findings ahead of advisory findings within the default cap", () => {
  const advisoryFindings = Array.from({ length: 30 }, (_, index) => ({
    enforcement: {
      level: "advisory" as const,
      source: {
        file: "ropes.toml",
        key: "rules.advisory",
        kind: "file" as const,
      },
    },
    fixable: false,
    message: `advisory ${index}`,
    path: ".prettierrc.json",
    range: { start: { column: 1, line: index + 1 } },
    rule: `adv-${index}`,
    severity: "warning" as const,
    source: "bun-fmt",
  }));
  const blockingFinding = {
    fixable: false,
    message: "blocking error must appear",
    path: ".prettierrc.json",
    range: { start: { column: 1, line: 99 } },
    rule: "must-show",
    severity: "error" as const,
    source: "bun-fmt",
  };
  const result = makeResult([
    {
      adapter: "bun-fmt",
      findings: [...advisoryFindings, blockingFinding],
      path: ".prettierrc.json",
      status: "findings",
    },
  ]);
  const text = renderHuman(result);
  expect(text).toContain("blocking error must appear");
  expect(text).toContain("(advisory) omitted");
});

test("summarizeResult handles empty messages and empty incomplete reasons cleanly", () => {
  const result = makeResult([
    {
      adapter: "bun-fmt",
      findings: [
        {
          fixable: false,
          message: "",
          path: ".prettierrc.json",
          range: { start: { column: 1, line: 1 } },
          rule: "empty-msg",
          severity: "error",
          source: "bun-fmt",
        },
      ],
      path: ".prettierrc.json",
      reason: "",
      status: "incomplete",
    },
  ]);
  const summary = parseSummary(structuredClone(summarizeResult(result)));
  expect(summary.ok).toBe(true);
  if (summary.ok) {
    expect(summary.value.incomplete[0]?.reason).toBe("no reason given");
    expect(summary.value.blocking.rules[0]?.sample[0]?.message).toBe("");
  }
});
