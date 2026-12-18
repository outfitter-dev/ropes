import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { StepOutcome } from "../src/adapters/adapter.ts";
import type { FileInput } from "../src/adapters/batch.ts";
import { runInspect } from "../src/commands/inspect.ts";
import { loadRunReport, saveRunReport } from "../src/commands/run-store.ts";
import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import { parsePlan, parseResult } from "../src/contracts/parse.ts";
import type { Result } from "../src/contracts/result.ts";
import {
  decodeResult,
  encodePlan,
  encodeResult,
} from "../src/contracts/wire.ts";
import { resolvePlan } from "../src/policy/resolve.ts";
import { renderInspect } from "../src/render/inspect.ts";
import { runPlan } from "../src/runner/run.ts";
import { describeFake, fakeAdapter, PASSED } from "./fake-adapter.ts";

const CORE = "packages/core/tsconfig.json";
const STORE = "packages/store/tsconfig.json";
const SHARED = "packages/core/src/index.ts";

const projectDescriptor = (file: string, inputs: readonly string[]) =>
  describeFake({
    enabledBy: "typescript.enabled",
    extensions: [".ts"],
    id: "fake-ts",
    project: { file, inputs: new Set(inputs) },
    tool: "fake-tsc",
    unit: "workspace",
    writes: false,
  });

const core = projectDescriptor(CORE, [SHARED, "packages/core/src/b.ts"]);
const store = projectDescriptor(STORE, [SHARED, "packages/store/src/s.ts"]);

const plan = (root: string) =>
  resolvePlan({
    config: DEFAULT_CONFIG,
    descriptors: [core, store],
    packages: [],
    paths: [SHARED, "packages/core/src/b.ts", "packages/store/src/s.ts"],
    root,
    selection: { kind: "workspace" },
  });

const override: StepOutcome = {
  findings: [
    {
      fixable: false,
      message: "This member must have an 'override' modifier",
      path: SHARED,
      range: { start: { column: 3, line: 4 } },
      rule: "TS4114",
      severity: "error",
      source: "fake-tsc",
    },
  ],
  status: "findings",
};

const coreAdapter = (failShared: boolean) =>
  fakeAdapter({
    check: (file: FileInput) =>
      Promise.resolve(failShared && file.path === SHARED ? override : PASSED),
    descriptor: core,
  });
const storeAdapter = () => fakeAdapter({ descriptor: store });

const inScratch = async (body: (dir: string) => Promise<void>) => {
  const dir = await mkdtemp(path.join(tmpdir(), "ropes-project-identity-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

const stepsOn = (result: Result, file: string) =>
  result.steps
    .filter((step) => step.path === file)
    .map(({ adapter, project, status }) => ({ adapter, project, status }));

test("two projects that read one file plan separate steps and batches under one adapter id", () => {
  const resolved = plan("/repo");
  const shared = resolved.paths.find((entry) => entry.path === SHARED);
  expect(
    shared?.steps.map(({ adapter, project }) => [adapter, project])
  ).toEqual([
    ["fake-ts", CORE],
    ["fake-ts", STORE],
  ]);
  expect(
    resolved.batches.map(({ adapter, paths, project }) => [
      adapter,
      project,
      paths,
    ])
  ).toEqual([
    ["fake-ts", CORE, ["packages/core/src/b.ts", SHARED]],
    ["fake-ts", STORE, [SHARED, "packages/store/src/s.ts"]],
  ]);
});

test("a pass in one project never masks a failure in another", async () => {
  const resolved = plan("/repo");
  const result = await runPlan(resolved, [coreAdapter(true), storeAdapter()], {
    mode: "check",
  });
  expect(stepsOn(result, SHARED)).toEqual([
    { adapter: "fake-ts", project: CORE, status: "findings" },
    { adapter: "fake-ts", project: STORE, status: "passed" },
  ]);
  expect(result.outcome).toBe("findings");
});

test("a project whose engine did not run stays incomplete beside a project that passed", async () => {
  const resolved = plan("/repo");
  const result = await runPlan(resolved, [coreAdapter(false)], {
    mode: "check",
  });
  expect(stepsOn(result, SHARED)).toEqual([
    { adapter: "fake-ts", project: CORE, status: "passed" },
    { adapter: "fake-ts", project: STORE, status: "incomplete" },
  ]);
  const missing = result.steps.find((step) => step.project === STORE);
  expect(missing?.reason).toBe(
    `no adapter registered for "fake-ts (${STORE})"`
  );
  expect(result.outcome).toBe("incomplete");
});

test("wire JSON keeps each project's steps, including passed batches", async () => {
  const resolved = plan("/repo");
  for (const failShared of [false, true]) {
    // eslint-disable-next-line no-await-in-loop -- two independent cases
    const result = await runPlan(
      resolved,
      [coreAdapter(failShared), storeAdapter()],
      { mode: "check" }
    );
    const wire = structuredClone(encodeResult(result));
    expect(decodeResult(wire)).toEqual(result);
    const parsed = parseResult(wire);
    expect(parsed.ok && parsed.value).toEqual(result);
  }
  const clean = await runPlan(resolved, [coreAdapter(false), storeAdapter()], {
    mode: "check",
  });
  const wire = encodeResult(clean);
  expect(wire.steps).toEqual([]);
  expect(wire.passed).toEqual([{ batch: 0 }, { batch: 1 }]);
});

test("a saved run keeps project identity through inspection", async () => {
  await inScratch(async (base) => {
    const repo = path.join(base, "repo");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    const env = { ROPES_STATE_HOME: path.join(base, "state") };
    const result = await runPlan(plan(repo), [coreAdapter(false)], {
      mode: "check",
    });
    const saved = await saveRunReport(result, { env });
    expect(saved.ok).toBe(true);
    const inspected = await runInspect({ cwd: repo }, { env });
    expect(inspected.ok).toBe(true);
    if (!inspected.ok || inspected.value.kind !== "report") {
      return;
    }
    const { report } = inspected.value;
    expect(
      report.steps
        .filter((step) => step.path === SHARED)
        .map(({ project, status }) => [project, status])
    ).toEqual([
      [CORE, "passed"],
      [STORE, "incomplete"],
    ]);
    expect(renderInspect(report)).toContain(`${SHARED}  [fake-ts (${STORE})]`);
  });
});

const version8 = (root: string): Record<string, unknown> => {
  const step = {
    adapter: "oxlint",
    tool: "oxlint",
    versionRange: "*",
    writes: false,
  };
  return {
    outcome: "clean",
    plan: {
      batches: [{ ...step, package: ".", paths: ["src/a.ts"] }],
      paths: [{ package: ".", path: "src/a.ts", policy: [], steps: [step] }],
      root,
      schemaVersion: 8,
      selection: { kind: "workspace" },
    },
    schemaVersion: 8,
    steps: [
      { adapter: "oxlint", findings: [], path: "src/a.ts", status: "passed" },
    ],
  };
};

test("version 8 results and saved runs read as the current version", async () => {
  const parsed = parseResult(version8("/repo"));
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.value.schemaVersion).toBe(9);
    expect(parsed.value.plan.schemaVersion).toBe(9);
    expect(parsed.value.steps[0]?.project).toBeUndefined();
  }
  const unknown = parseResult({ ...version8("/repo"), schemaVersion: 7 });
  expect(unknown.ok).toBe(false);
  if (!unknown.ok) {
    expect(unknown.error.kind).toBe("unknown-version");
  }

  await inScratch(async (base) => {
    const repo = path.join(base, "repo");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    const env = { ROPES_STATE_HOME: path.join(base, "state") };
    const current = parseResult(version8(repo));
    expect(current.ok).toBe(true);
    if (!current.ok) {
      return;
    }
    const saved = await saveRunReport(current.value, { env });
    expect(saved.ok).toBe(true);
    if (!saved.ok) {
      return;
    }
    // Rewrite the stored file as an earlier build would have saved it.
    const file = saved.path;
    const text = await Bun.file(file).text();
    const earlier = text.replaceAll(
      /"schemaVersion":\s*9/gu,
      '"schemaVersion": 8'
    );
    expect(earlier).not.toBe(text);
    await Bun.write(file, earlier);
    const loaded = await loadRunReport(repo, "latest", { env });
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.record.result.schemaVersion).toBe(9);
      expect(loaded.record.runId).toBe(saved.runId);
    }
  });
});

/**
 * Writes a current document as a version 8 build would have: the project
 * stays on batches, which carry `paths`, and leaves every step.
 */
const asVersion8 = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(asVersion8);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const isBatch = "paths" in value && "adapter" in value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => isBatch || key !== "project")
      .map(([key, item]) =>
        key === "schemaVersion" && item === 9
          ? [key, 8]
          : [key, asVersion8(item)]
      )
  );
};

// Version 8 checked one root project, so a file sat in one batch per adapter.
const coreOnly = (root: string) =>
  resolvePlan({
    config: DEFAULT_CONFIG,
    descriptors: [core],
    packages: [],
    paths: [SHARED, "packages/core/src/b.ts"],
    root,
    selection: { kind: "workspace" },
  });

test("a version 8 project run gives its steps the batch's project", async () => {
  const result = await runPlan(coreOnly("/repo"), [coreAdapter(true)], {
    mode: "check",
  });
  expect(result.outcome).toBe("findings");
  for (const document of [result, encodeResult(result)]) {
    const earlier = asVersion8(structuredClone(document));
    expect(JSON.stringify(earlier)).not.toContain('"schemaVersion":9');
    const parsed = parseResult(earlier);
    expect(parsed.ok && parsed.value).toEqual(result);
  }

  await inScratch(async (base) => {
    const repo = path.join(base, "repo");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    const env = { ROPES_STATE_HOME: path.join(base, "state") };
    const current = await runPlan(coreOnly(repo), [coreAdapter(true)], {
      mode: "check",
    });
    const saved = await saveRunReport(current, { env });
    expect(saved.ok).toBe(true);
    if (!saved.ok) {
      return;
    }
    const stored: unknown = await Bun.file(saved.path).json();
    await Bun.write(saved.path, JSON.stringify(asVersion8(stored)));
    const inspected = await runInspect({ cwd: repo }, { env });
    expect(inspected.ok).toBe(true);
    if (inspected.ok && inspected.value.kind === "report") {
      expect(inspected.value.report.steps).toEqual(current.steps);
      expect(
        inspected.value.report.steps.map(({ path: file, project, status }) => [
          file,
          project,
          status,
        ])
      ).toEqual([
        ["packages/core/src/b.ts", CORE, "passed"],
        [SHARED, CORE, "findings"],
      ]);
    }
  });
});

test("version 8 upgrade preserves malformed entries so schema validation rejects them", async () => {
  const resolved = coreOnly("/repo");
  const result = await runPlan(resolved, [coreAdapter(true)], {
    mode: "check",
  });
  const wireResult = encodeResult(result);
  const wirePlan = encodePlan(resolved);

  const malformedResults: unknown[] = [
    asVersion8({ ...result, steps: [...result.steps, null] }),
    asVersion8({ ...wireResult, steps: [...wireResult.steps, null] }),
    asVersion8({
      ...result,
      plan: { ...resolved, paths: [...resolved.paths, null] },
    }),
    asVersion8({
      ...wireResult,
      plan: { ...wirePlan, paths: [...wirePlan.paths, null] },
    }),
  ];
  for (const doc of malformedResults) {
    expect(parseResult(doc)).toMatchObject({
      error: { kind: "invalid" },
      ok: false,
    });
  }

  const malformedPlans: unknown[] = [
    asVersion8({
      ...resolved,
      paths: resolved.paths.map((entry, index) =>
        index === 0 ? { ...entry, steps: [...entry.steps, null] } : entry
      ),
    }),
    asVersion8({
      ...wirePlan,
      stepProfiles: wirePlan.stepProfiles.map((steps, index) =>
        index === 0 ? [...steps, null] : steps
      ),
    }),
    asVersion8({ ...resolved, paths: "not-an-array" }),
    asVersion8({ ...wirePlan, paths: "not-an-array" }),
  ];
  for (const doc of malformedPlans) {
    expect(parsePlan(doc)).toMatchObject({
      error: { kind: "invalid" },
      ok: false,
    });
  }
});
