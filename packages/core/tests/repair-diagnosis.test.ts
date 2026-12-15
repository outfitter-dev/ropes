import { expect, test } from "bun:test";

import {
  RepairPathProbeSchema,
  RepairRecordSchema,
} from "../src/contracts/repair.ts";
import { diagnoseRepairs, parseResult } from "../src/index.ts";
import resultFixture from "./fixtures/result.json" with { type: "json" };
import { inputFor } from "./repair-input.ts";

test("repair diagnosis retains incomplete reasons and marks missing evidence unknown", () => {
  const parsed = parseResult(resultFixture);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  const original = parsed.value;
  const current = {
    ...original,
    steps: original.steps.filter((step) => step.adapter === "bun-fence"),
  };
  const record = RepairRecordSchema.parse({
    ...inputFor(original),
    capturedAt: "2026-11-20T23:00:00.000Z",
    evidence: "observed",
    id: "0".repeat(64),
    result: current,
    schemaVersion: 1,
    tools: [
      {
        problem: "bun 1.3.0 does not satisfy 1.4.4",
        tool: "bun",
        version: "1.3.0",
        versionRange: "1.4.4",
      },
    ],
  });
  const [diagnosis] = diagnoseRepairs([record]);
  if (diagnosis === undefined) {
    throw new Error("Expected a repair diagnosis.");
  }
  const rumdl = diagnosis.steps.find(({ adapter }) => adapter === "rumdl");
  if (rumdl === undefined || !rumdl.original.observed) {
    throw new Error("Expected the original rumdl evidence.");
  }
  expect(rumdl.current).toEqual({
    adapter: null,
    findings: [],
    observed: false,
    path: null,
    reason: null,
    status: "unknown",
  });
  expect(rumdl.change).toBe("removed");
  expect(rumdl.original).toMatchObject({
    adapter: "rumdl",
    observed: true,
    path: "docs/guide.md",
    status: "findings",
  });
  const bun = diagnosis.steps.find(({ adapter }) => adapter === "bun-fence");
  if (bun === undefined || !bun.current.observed) {
    throw new Error("Expected current bun-fence evidence.");
  }
  expect(bun.current).toMatchObject({
    adapter: "bun-fence",
    observed: true,
    path: "docs/guide.md",
    reason: "bun 1.4.4 is required, found 1.3.0",
    status: "incomplete",
  });
  const [status] = record.tools;
  const [tool] = diagnosis.tools;
  if (status === undefined || tool === undefined) {
    throw new Error("Expected retained tool evidence.");
  }
  expect(tool).toEqual({
    outcome: "problem",
    status,
    tool: "bun",
  });
  expect(diagnosis.childPathProbe).toEqual({ observed: false });
  expect(diagnosis.parent).toEqual({ availability: "unknown" });
});

test("repair diagnosis preserves duplicate steps without pairing them", () => {
  const parsed = parseResult(resultFixture);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  const result = parsed.value;
  const duplicate = { ...result, steps: [...result.steps, ...result.steps] };
  const record = RepairRecordSchema.parse({
    ...inputFor(result),
    capturedAt: "2026-11-20T23:00:00.000Z",
    evidence: "observed",
    id: "0".repeat(64),
    original: duplicate,
    result: duplicate,
    schemaVersion: 1,
  });
  const [diagnosis] = diagnoseRepairs([record]);
  if (diagnosis === undefined) {
    throw new Error("Expected a duplicate-step diagnosis.");
  }
  const rumdl = diagnosis.steps.filter(({ adapter }) => adapter === "rumdl");
  expect(rumdl).toHaveLength(4);
  expect(rumdl.every(({ change }) => change === "unmatched")).toBe(true);
  expect(rumdl.filter(({ original }) => original.observed)).toHaveLength(2);
  expect(rumdl.filter(({ current }) => current.observed)).toHaveLength(2);
});

test("repair lookup evidence rejects command paths and arguments", () => {
  for (const command of [
    "/private/bin/tool",
    "C:\\bin\\tool",
    "tool --flag",
    "../tool",
  ]) {
    expect(
      RepairPathProbeSchema.safeParse({ command, resolution: "direct" }).success
    ).toBe(false);
  }
});
