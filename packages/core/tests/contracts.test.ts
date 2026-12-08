import { expect, test } from "bun:test";

import { BUILT_ON_RULE } from "../src/adapters/built-on.ts";
import { MANAGED_RULE } from "../src/adapters/managed.ts";
import { UNKNOWN_RULE, UNUSED_RULE } from "../src/adapters/rumdl/markers.ts";
import { CONFLICT_RULE } from "../src/contracts/conflict.ts";
import {
  parseCleanup,
  parseFinding,
  parsePlan,
  parseResult,
} from "../src/contracts/parse.ts";
import { outcomeOf } from "../src/contracts/result.ts";
import { encodePlan, encodeResult } from "../src/contracts/wire.ts";

const fixture = (name: string): Promise<Record<string, unknown>> =>
  Bun.file(new URL(`fixtures/${name}.json`, import.meta.url)).json();

type Status = "passed" | "findings" | "fixed" | "incomplete";
const step = (status: Status) => ({
  adapter: "fake",
  findings: [],
  path: "a.md",
  status,
});

const [finding, plan, result] = await Promise.all([
  fixture("finding"),
  fixture("plan"),
  fixture("result"),
]);

test("Ropes-owned findings use the v4 namespace", () => {
  expect([
    MANAGED_RULE,
    BUILT_ON_RULE,
    CONFLICT_RULE,
    UNUSED_RULE,
    UNKNOWN_RULE,
  ]).toEqual([
    "ropes/managed-file",
    "ropes/preset-dependency",
    "ropes/fix-conflict",
    "ropes/unused-disable",
    "ropes/unknown-disable",
  ]);
});

test("the golden fixtures parse and round-trip through wire schema 8 unchanged", () => {
  const parsedFinding: unknown = parseFinding(finding);
  const parsedPlan = parsePlan(plan);
  const parsedResult = parseResult(result);
  expect(parsedFinding).toEqual({ ok: true, value: finding });
  expect(parsedPlan.ok).toBe(true);
  expect(parsedResult.ok).toBe(true);
  if (parsedPlan.ok && parsedResult.ok) {
    const encodedPlan: unknown = encodePlan(parsedPlan.value);
    const encodedResult: unknown = encodeResult(parsedResult.value);
    expect(encodedPlan).toEqual(plan);
    expect(encodedResult).toEqual(result);
  }
});

test("an unknown schema version is an error, never a guess", () => {
  for (const parse of [parsePlan, parseResult]) {
    expect(parse({ ...plan, schemaVersion: 99 })).toEqual({
      error: { found: 99, kind: "unknown-version" },
      ok: false,
    });
  }
});

test.each([2, 3, 4, 5, 6, 7])(
  "qualification rejects archived version %i plans and results",
  (version) => {
    for (const parsed of [
      parsePlan({ ...plan, schemaVersion: version }),
      parseResult({ ...result, schemaVersion: version }),
    ]) {
      expect(parsed).toEqual({
        error: { found: version, kind: "unknown-version" },
        ok: false,
      });
    }
  }
);

test("a missing schema version is invalid", () => {
  const parsed = parsePlan({ paths: [], root: "/repo" });
  expect(parsed.ok).toBe(false);
  expect(parsed.ok ? "" : parsed.error.kind).toBe("invalid");
});

test("a malformed document reports where it went wrong", () => {
  const parsed = parseFinding({ ...finding, severity: "fatal" });
  expect(parsed.ok ? [] : parsed.error).toMatchObject({ kind: "invalid" });
  expect(JSON.stringify(parsed)).toContain("severity");
});

test("a result whose outcome contradicts its steps is invalid", () => {
  for (const outcome of ["clean", "findings"]) {
    const parsed = parseResult({ ...result, outcome });
    expect(parsed.ok ? [] : parsed.error).toMatchObject({ kind: "invalid" });
    expect(JSON.stringify(parsed)).toContain("outcome");
  }
});

test("every step in the result fixture is a step its plan schedules", () => {
  const parsed = parseResult(result);
  if (!parsed.ok) {
    throw new Error("the result fixture did not parse");
  }
  const planned = new Set(
    parsed.value.plan.paths.flatMap((entry) =>
      entry.steps.map((planStep) => `${entry.path}:${planStep.adapter}`)
    )
  );
  for (const ran of parsed.value.steps) {
    expect(planned.has(`${ran.path}:${ran.adapter}`)).toBe(true);
  }
});

test("incomplete beats findings, and findings beat clean", () => {
  expect(outcomeOf([])).toBe("clean");
  expect(outcomeOf([step("passed"), step("fixed")])).toBe("clean");
  expect(outcomeOf([step("passed"), step("findings")])).toBe("findings");
  expect(outcomeOf([step("findings"), step("incomplete")])).toBe("incomplete");
});

test("cleanup retains its envelope version but rejects archived nested evidence", () => {
  const decodedPlan = parsePlan(plan);
  const decodedResult = parseResult(result);
  if (!decodedPlan.ok || !decodedResult.ok) {
    throw new Error("golden fixtures failed to parse");
  }
  const commit = "0".repeat(40);
  const scan = {
    commit,
    configFile: null,
    plan: decodedPlan.value,
    result: decodedResult.value,
    tree: commit,
  };
  const report = {
    at: "2026-11-20T23:00:00.000Z",
    evidence: "observed",
    history: [],
    inherited: [],
    introduced: [],
    outcome: "incomplete",
    policy: {
      anchor: commit,
      commit,
      file: "migration.json",
      rule: "local/example",
      ruleSha256: "0".repeat(64),
      schemaVersion: 1,
      scope: ["**/*.md"],
      sha256: "0".repeat(64),
    },
    reintroduced: [],
    removed: [],
    scans: { anchor: scan, candidate: scan, parent: scan },
    schemaVersion: 1,
    uncertainty: [],
    zero: null,
  };
  expect(parseCleanup(report).ok).toBe(true);
  for (const version of [2, 3, 4, 5, 6, 7]) {
    expect(
      parseCleanup({
        ...report,
        scans: {
          ...report.scans,
          candidate: {
            ...scan,
            plan: { ...decodedPlan.value, schemaVersion: version },
            result: { ...decodedResult.value, schemaVersion: version },
          },
        },
      })
    ).toMatchObject({ error: { kind: "invalid" }, ok: false });
  }
});
