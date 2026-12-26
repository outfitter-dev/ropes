import { expect, test } from "bun:test";

import { BASELINE_FILE, parseRecordedKey } from "../src/contracts/baseline.ts";
import type { Recorded } from "../src/contracts/baseline.ts";
import type { Finding } from "../src/contracts/finding.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import type { Plan } from "../src/contracts/plan.ts";
import type { StepResult } from "../src/contracts/result.ts";
import { retiredBy } from "../src/runner/baseline-keys.ts";
import { nextRecord } from "../src/runner/baseline-record.ts";
import { hold } from "../src/runner/baseline.ts";

const FILE = "shared/model.ts";
const RULE = "fake/T1";
const A = "a/project.json";
const B = "b/project.json";
const IN_A = `${RULE} (${A})`;
const IN_B = `${RULE} (${B})`;

const FINDING: Finding = {
  fixable: false,
  message: "bad",
  path: FILE,
  range: { start: { column: 1, line: 1 } },
  rule: "T1",
  severity: "error",
  source: "fake",
};

const planWith = (projects: readonly string[], recorded?: Recorded): Plan => {
  const step = {
    adapter: "fake",
    tool: "fake-tool",
    versionRange: "*",
    writes: false,
  };
  return {
    baseline: { file: BASELINE_FILE, sha256: "0" },
    batches: projects.map((project) => ({
      ...step,
      package: ".",
      paths: [FILE],
      project,
    })),
    paths: [
      {
        ...(recorded === undefined ? {} : { baseline: recorded }),
        package: ".",
        path: FILE,
        policy: [],
        steps: projects.map((project) => ({ ...step, project })),
      },
    ],
    root: "/repo",
    schemaVersion: SCHEMA_VERSION,
    selection: { kind: "workspace" },
  };
};

/** One step for each project, with that many findings of the rule. */
const found = (
  counts: Readonly<Record<string, number>>,
  status?: StepResult["status"]
): StepResult[] =>
  Object.entries(counts).map(([project, count]) => ({
    adapter: "fake",
    findings: Array.from({ length: count }, () => FINDING),
    path: FILE,
    project,
    status: status ?? (count === 0 ? "passed" : "findings"),
  }));

const recordAfter = (
  projects: readonly string[],
  recorded: Recorded | undefined,
  steps: StepResult[],
  extra: { acceptNew?: boolean; confirmedOnly?: boolean } = {}
) =>
  nextRecord(
    planWith(projects),
    steps,
    recorded === undefined ? undefined : new Map([[FILE, recorded]]),
    { acceptNew: false, gone: new Set(), ...extra }
  );

test("a fix in one project cannot make room for a finding in another", () => {
  const recorded = { [IN_A]: 1 };
  const old = hold(planWith([A, B], recorded), found({ [A]: 1, [B]: 0 }));
  expect(old.summary).toEqual({ fixed: 0, held: 1, over: [] });
  expect(old.steps[0]?.findings[0]?.enforcement).toEqual({
    level: "advisory",
    source: { file: BASELINE_FILE, key: IN_A, kind: "file" },
  });
  const swapped = hold(planWith([A, B], recorded), found({ [A]: 0, [B]: 1 }));
  expect(swapped.summary).toEqual({ fixed: 1, held: 0, over: [] });
  expect(swapped.steps[1]?.findings[0]?.enforcement).toBeUndefined();
});

test("a project over its own count blocks alone", () => {
  const held = hold(
    planWith([A, B], { [IN_A]: 1, [IN_B]: 1 }),
    found({ [A]: 2, [B]: 1 })
  );
  expect(held.summary).toEqual({
    fixed: 0,
    held: 1,
    over: [{ found: 2, path: FILE, recorded: 1, rule: IN_A }],
  });
  expect(
    held.steps.map(({ findings }) =>
      findings.map(({ enforcement }) => enforcement?.level)
    )
  ).toEqual([[undefined, undefined], ["advisory"]]);
});

test("a count without a project holds every project together, as it did", () => {
  for (const [projects, counts] of [
    [[A], { [A]: 2 }],
    [[A, B], { [A]: 1, [B]: 1 }],
    [[A, B], { [A]: 0, [B]: 2 }],
  ] as const) {
    const held = hold(planWith(projects, { [RULE]: 2 }), found(counts));
    expect(held.summary).toEqual({ fixed: 0, held: 2, over: [] });
  }
  const over = hold(planWith([A, B], { [RULE]: 2 }), found({ [A]: 1, [B]: 2 }));
  expect(over.summary).toEqual({
    fixed: 0,
    held: 0,
    over: [{ found: 3, path: FILE, recorded: 2, rule: RULE }],
  });
});

test("one project keeps plain keys and several projects name theirs", () => {
  expect(recordAfter([A], undefined, found({ [A]: 2 })).entries).toEqual({
    [FILE]: { [RULE]: 2 },
  });
  const several = recordAfter([A, B], undefined, found({ [A]: 2, [B]: 1 }));
  expect(several.entries).toEqual({ [FILE]: { [IN_A]: 2, [IN_B]: 1 } });
  expect(several.accepted).toBe(3);
});

test("a plain count is split between the projects that still report it", () => {
  const split = recordAfter([A, B], { [RULE]: 3 }, found({ [A]: 2, [B]: 1 }));
  expect(split).toMatchObject({
    accepted: 0,
    entries: { [FILE]: { [IN_A]: 2, [IN_B]: 1 } },
    lowered: 0,
    moved: 3,
    pending: [],
  });
  const fixed = recordAfter([A, B], { [RULE]: 3 }, found({ [A]: 1, [B]: 0 }));
  expect(fixed).toMatchObject({
    entries: { [FILE]: { [IN_A]: 1 } },
    lowered: 2,
    moved: 1,
    silent: [],
  });
});

test("upkeep leaves a plain count whole, for a person to split", () => {
  const upkeep = recordAfter([A, B], { [RULE]: 3 }, found({ [A]: 1, [B]: 1 }), {
    confirmedOnly: true,
  });
  expect(upkeep).toMatchObject({
    entries: { [FILE]: { [RULE]: 3 } },
    lowered: 0,
    moved: 0,
  });
});

test("counts of a project the config dropped go, whatever still checks the file", () => {
  const OLD = "fake/T1 (old/project.json)";
  const LOCAL = "fake/local/no-debug (server)";
  const retired = retiredBy([
    { id: "fake", project: { file: A, inputs: new Set<string>() } },
  ]);
  const unplanned = "old/only.ts";
  const sparse = "old/sparse.ts";
  const next = nextRecord(
    planWith([]),
    [],
    new Map<string, Recorded>([
      [FILE, { [IN_A]: 1, [OLD]: 2 }],
      [unplanned, { [LOCAL]: 1, [OLD]: 3, "off/T1 (old/project.json)": 1 }],
      [sparse, { [OLD]: 4 }],
    ]),
    {
      acceptNew: false,
      gone: new Set(),
      held: new Set([sparse]),
      retired,
    }
  );
  expect(next.entries).toEqual({
    [FILE]: { [IN_A]: 1 },
    [sparse]: { [OLD]: 4 },
    [unplanned]: { [LOCAL]: 1, "off/T1 (old/project.json)": 1 },
  });
  expect(next.lowered).toBe(5);
  // A tool that is switched off is still listed, without a project.
  expect(retiredBy([{ id: "fake" }])(OLD)).toBe(false);
});

test("a local rule whose name ends in brackets names no project", () => {
  const key = "fake/local/no-debug (server)";
  expect(parseRecordedKey(key)).toEqual({ rule: key });
  expect(parseRecordedKey(IN_A)).toEqual({ project: A, rule: RULE });
});

test("the count of a project the plan no longer has comes down", () => {
  const renamed = recordAfter([A, B], { "fake/T1 (old/project.json)": 2 }, [
    ...found({ [A]: 1, [B]: 0 }),
  ]);
  expect(renamed).toMatchObject({
    entries: {},
    lowered: 2,
    pending: [{ found: 1, path: FILE, recorded: 0, rule: IN_A }],
  });
});

test("a plain count stays whole when the split would be a guess", () => {
  const over = recordAfter([A, B], { [RULE]: 1 }, found({ [A]: 1, [B]: 1 }));
  expect(over).toMatchObject({
    entries: { [FILE]: { [RULE]: 1 } },
    moved: 0,
    pending: [{ found: 2, path: FILE, recorded: 1, rule: RULE }],
  });
  const unfinished = recordAfter(
    [A, B],
    { [RULE]: 2 },
    found({ [A]: 1, [B]: 0 }, "incomplete")
  );
  expect(unfinished).toMatchObject({
    entries: { [FILE]: { [RULE]: 2 } },
    lowered: 0,
    moved: 0,
  });
  const accepted = recordAfter(
    [A, B],
    { [RULE]: 1 },
    found({ [A]: 1, [B]: 1 }),
    {
      acceptNew: true,
    }
  );
  expect(accepted).toMatchObject({
    accepted: 1,
    entries: { [FILE]: { [IN_A]: 1, [IN_B]: 1 } },
    pending: [],
  });
});
