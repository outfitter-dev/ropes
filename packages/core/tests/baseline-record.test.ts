import { expect, test } from "bun:test";

import { BASELINE_FILE } from "../src/contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../src/contracts/baseline.ts";
import type { Finding } from "../src/contracts/finding.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import type { Plan } from "../src/contracts/plan.ts";
import type { StepResult } from "../src/contracts/result.ts";
import { nextRecord } from "../src/runner/baseline-record.ts";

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

const PLAN: Plan = {
  batches: [],
  paths: ["a.md", "b.md"].map((file) => ({
    package: ".",
    path: file,
    policy: [],
    steps: [
      { adapter: "fake", tool: "fake-tool", versionRange: "*", writes: false },
    ],
  })),
  root: "/repo",
  schemaVersion: SCHEMA_VERSION,
  selection: { kind: "workspace" },
};

const ran = (
  findings: Finding[],
  status: StepResult["status"] = "findings"
): StepResult[] => [{ adapter: "fake", findings, path: "a.md", status }];

const record = (entries: Record<string, Recorded>) =>
  new Map(Object.entries(entries));

const NONE = { acceptNew: false, gone: new Set<string>() };

const LIMIT: CeilingsRecord = { "max-lines": { "a.md": 800 }, version: 1 };

test("a numeric ceiling keeps growth pending even when asked to accept counts", () => {
  const rules = ["eslint(max-lines)", "lint/max-lines", "max-lines"];
  const steps = ran([
    ...rules.map((rule) => finding(rule)),
    finding("other"),
    finding("max-lines", { path: "b.md" }),
  ]);
  const next = nextRecord(PLAN, steps, record({}), {
    ...NONE,
    acceptNew: true,
    ceilings: LIMIT,
  });
  expect(next.entries).toEqual({
    "a.md": { "fake/other": 1 },
    "b.md": { "fake/max-lines": 1 },
  });
  expect(next.accepted).toBe(2);
  expect(next.pending.map(({ rule }) => rule)).toEqual(
    rules.map((id) => `fake/${id}`)
  );
});

test("a superseded count cannot cover growth or increase", () => {
  const current = record({ "a.md": { "fake/max-lines": 1 } });
  const growth = finding("max-lines");
  for (const findings of [[growth], [growth, growth]]) {
    const next = nextRecord(PLAN, ran(findings), current, {
      ...NONE,
      acceptNew: true,
      ceilings: LIMIT,
    });
    expect(next.pending).toHaveLength(1);
    expect(next.pending[0]?.found).toBe(findings.length);
    expect(next.pending[0]?.recorded).toBe(0);
    expect(next.entries).toEqual(Object.fromEntries(current));
  }
});

test("a first record takes every blocking finding, sorted", () => {
  const next = nextRecord(
    PLAN,
    ran([
      finding("z"),
      finding("a", { path: "b.md" }),
      finding("a"),
      finding("a"),
      finding("quiet", {
        enforcement: {
          level: "advisory",
          source: { file: "ropes.toml", key: "fake/quiet", kind: "file" },
        },
      }),
    ]),
    undefined,
    NONE
  );
  expect(next.accepted).toBe(4);
  expect(next.pending).toEqual([]);
  expect(JSON.stringify(next.entries)).toBe(
    JSON.stringify({
      "a.md": { "fake/a": 2, "fake/z": 1 },
      "b.md": { "fake/a": 1 },
    })
  );
});

test("an existing record only comes down unless more is asked for", () => {
  const steps = ran([
    finding("a", {
      enforcement: {
        level: "advisory",
        source: { file: BASELINE_FILE, key: "fake/a", kind: "file" },
      },
    }),
    finding("new"),
  ]);
  const current = record({
    "a.md": { "fake/a": 3 },
    "gone.md": { "fake/a": 1 },
    "kept.md": { "fake/a": 1 },
  });
  const gone = new Set(["gone.md"]);
  const next = nextRecord(PLAN, steps, current, { acceptNew: false, gone });
  expect(next.entries).toEqual({
    "a.md": { "fake/a": 1 },
    "kept.md": { "fake/a": 1 },
  });
  expect(next.lowered).toBe(2);
  expect(next.accepted).toBe(0);
  expect(next.pending).toEqual([
    { found: 1, path: "a.md", recorded: 0, rule: "fake/new" },
  ]);
  // A file absent on purpose keeps its entry, whatever the run reports.
  const held = nextRecord(PLAN, steps, current, {
    acceptNew: false,
    gone: new Set(),
    held: new Set(["a.md", "gone.md"]),
  });
  expect(held.entries).toMatchObject({
    "a.md": { "fake/a": 3 },
    "gone.md": { "fake/a": 1 },
  });
  expect(held.lowered).toBe(0);
  const more = nextRecord(PLAN, steps, current, { acceptNew: true, gone });
  expect(more.entries["a.md"]).toEqual({ "fake/a": 1, "fake/new": 1 });
  expect(more.accepted).toBe(1);
  expect(more.pending).toEqual([]);
});

test("a count stays when its check did not run", () => {
  const current = record({
    "a.md": { "fake/a": 2, "other/a": 1 },
    "b.md": { "fake/a": 1 },
  });
  const unfinished = nextRecord(PLAN, ran([], "incomplete"), current, NONE);
  expect(unfinished.entries).toEqual(Object.fromEntries(current));
  expect(unfinished.lowered).toBe(0);
  // `other` has no step on the file, so nothing says its finding is fixed.
  const clean = nextRecord(PLAN, ran([], "passed"), current, NONE);
  expect(clean.entries).toEqual({ "a.md": { "other/a": 1 } });
  expect(clean.lowered).toBe(3);
});

test("a rule the config holds at advisory keeps its record", () => {
  const quiet = finding("a", {
    enforcement: {
      level: "advisory",
      source: { file: "ropes.toml", key: "fake/a", kind: "file" },
    },
  });
  const current = record({ "a.md": { "fake/a": 2 } });
  const held = nextRecord(PLAN, ran([quiet, quiet]), current, NONE);
  expect(held.entries).toEqual({ "a.md": { "fake/a": 2 } });
  expect(held.lowered).toBe(0);
  const fewer = nextRecord(PLAN, ran([quiet]), current, NONE);
  expect(fewer.entries).toEqual({ "a.md": { "fake/a": 1 } });
});

test("a path the record cannot name is left out", () => {
  const next = nextRecord(
    PLAN,
    ran([finding("a"), finding("a", { path: "b.md" })]),
    undefined,
    {
      ...NONE,
      names: (file) => file !== "b.md",
    }
  );
  expect(next.entries).toEqual({ "a.md": { "fake/a": 1 } });
});

test("a lowering under a rule Ropes does not ship is unconfirmed", () => {
  const current = record({
    "a.md": { "fake/a": 2, "fake/b": 1 },
    "b.md": { "fake/a": 1 },
  });
  const next = nextRecord(PLAN, ran([finding("b")]), current, NONE);
  expect(next.entries).toEqual({ "a.md": { "fake/b": 1 } });
  expect(next.lowered).toBe(3);
  expect(next.unconfirmed).toBe(3);
  // Gone from both files that recorded it, which a changed scope looks like.
  expect(next.silent).toEqual(["fake/a"]);
});

test("a rule fixed in its only file is not called silent", () => {
  const current = record({ "a.md": { "fake/a": 1 } });
  const next = nextRecord(PLAN, ran([]), current, NONE);
  expect(next.unconfirmed).toBe(1);
  expect(next.silent).toEqual([]);
});

test("a rule that still reports somewhere is not called silent", () => {
  const both = { "a.md": { "fake/a": 1 }, "b.md": { "fake/a": 1 } };
  // A file the plan leaves alone still records the rule.
  const kept = nextRecord(
    PLAN,
    ran([]),
    record({ ...both, "c.md": { "fake/a": 4 } }),
    NONE
  );
  expect(kept.entries).toEqual({ "c.md": { "fake/a": 4 } });
  expect(kept.silent).toEqual([]);
  // A check that did not run lowers nothing, so nothing is said.
  const stopped = nextRecord(PLAN, ran([], "incomplete"), record(both), NONE);
  expect(stopped.unconfirmed).toBe(0);
  expect(stopped.silent).toEqual([]);
});

test("a first record counts each project's findings of one rule apart", () => {
  const core = "packages/core/tsconfig.json";
  const store = "packages/store/tsconfig.json";
  const plan: Plan = {
    ...PLAN,
    paths: [
      {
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
  };
  const next = nextRecord(
    plan,
    [
      {
        adapter: "fake",
        findings: [finding("a")],
        path: "a.md",
        project: core,
        status: "findings",
      },
      {
        adapter: "fake",
        findings: [finding("a")],
        path: "a.md",
        project: store,
        status: "findings",
      },
    ],
    undefined,
    NONE
  );
  expect(next.entries).toEqual({
    "a.md": {
      [`fake/a (${core})`]: 1,
      [`fake/a (${store})`]: 1,
    },
  });
});

test("asked for confirmed lowerings only, a rule Ropes does not ship keeps its count", () => {
  const current = record({ "a.md": { "fake/a": 2 } });
  const next = nextRecord(PLAN, ran([finding("a")]), current, {
    ...NONE,
    confirmedOnly: true,
  });
  expect(next.entries).toEqual({ "a.md": { "fake/a": 2 } });
  expect(next.lowered).toBe(0);
  expect(next.skipped).toBe(1);
});
