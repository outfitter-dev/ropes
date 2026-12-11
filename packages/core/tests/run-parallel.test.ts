import { expect, test } from "bun:test";

import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import { resolvePlan } from "../src/policy/resolve.ts";
import { runConcurrent } from "../src/runner/concurrent.ts";
import { runPlan } from "../src/runner/run.ts";
import { FIXED, PASSED, fakeAdapter } from "./fake-adapter.ts";

test("check mode probes eagerly, runs batches concurrently, and preserves deterministic plan order", async () => {
  let probeInFlight = 0;
  let maxProbes = 0;
  let checkInFlight = 0;
  let maxChecks = 0;

  const probeAGate = Promise.withResolvers<undefined>();
  const checkAGate = Promise.withResolvers<undefined>();

  const first = fakeAdapter({
    check: async () => {
      checkInFlight += 1;
      maxChecks = Math.max(maxChecks, checkInFlight);
      await checkAGate.promise;
      checkInFlight -= 1;
      return PASSED;
    },
    descriptor: { id: "first", tool: "first-tool" },
    probe: async () => {
      probeInFlight += 1;
      maxProbes = Math.max(maxProbes, probeInFlight);
      await probeAGate.promise;
      probeInFlight -= 1;
      return { available: true };
    },
  });

  const second = fakeAdapter({
    check: () => {
      checkInFlight += 1;
      maxChecks = Math.max(maxChecks, checkInFlight);
      checkAGate.resolve(undefined);
      checkInFlight -= 1;
      return Promise.resolve(PASSED);
    },
    descriptor: {
      enabledBy: "markdown.fences",
      id: "second",
      tool: "second-tool",
    },
    probe: () => {
      probeInFlight += 1;
      maxProbes = Math.max(maxProbes, probeInFlight);
      probeAGate.resolve(undefined);
      probeInFlight -= 1;
      return Promise.resolve({ available: true });
    },
  });

  const plan = resolvePlan({
    config: DEFAULT_CONFIG,
    descriptors: [first.descriptor, second.descriptor],
    packages: [],
    paths: ["a.md", "b.md"],
    root: "/repo",
    selection: { kind: "workspace" },
  });

  const result = await runPlan(plan, [first, second], {
    mode: "check",
    platform: "linux",
  });

  expect(maxProbes).toBe(2);
  expect(maxChecks).toBe(2);
  expect(result.steps.map((step) => [step.path, step.adapter])).toEqual([
    ["a.md", "first"],
    ["a.md", "second"],
    ["b.md", "first"],
    ["b.md", "second"],
  ]);
});

test("fix mode runs writing batches sequentially", async () => {
  let inFlight = 0;
  let maxInFlight = 0;

  const make = (
    id: string,
    enabledBy: "markdown.enabled" | "markdown.fences"
  ) =>
    fakeAdapter({
      descriptor: { enabledBy, id, tool: `${id}-tool` },
      fix: async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await Bun.sleep(10);
        inFlight -= 1;
        return FIXED;
      },
    });

  const first = make("first", "markdown.enabled");
  const second = make("second", "markdown.fences");
  const plan = resolvePlan({
    config: DEFAULT_CONFIG,
    descriptors: [first.descriptor, second.descriptor],
    packages: [],
    paths: ["a.md"],
    root: "/repo",
    selection: { kind: "workspace" },
  });

  await runPlan(plan, [first, second], { mode: "fix", platform: "linux" });
  expect(maxInFlight).toBe(1);
});

test("runConcurrent preserves undefined results and drains in-flight workers on error", async () => {
  const preserved = await runConcurrent([1, undefined, 3], 2, (item) =>
    Promise.resolve(item)
  );
  expect(preserved).toEqual([1, undefined, 3]);

  const started: number[] = [];
  let inFlightFinished = false;
  const gate = Promise.withResolvers<undefined>();
  const failing = runConcurrent([0, 1, 2, 3], 2, async (item) => {
    started.push(item);
    if (item === 0) {
      await gate.promise;
      inFlightFinished = true;
      return item;
    }
    if (item === 1) {
      setTimeout(() => {
        gate.resolve(undefined);
      }, 15);
      throw new Error("boom");
    }
    return item;
  });
  const caught = await failing.catch((error: unknown) => error);
  expect(caught).toBeInstanceOf(Error);
  expect(String(caught)).toContain("boom");
  expect(inFlightFinished).toBe(true);
  expect(started).toEqual([0, 1]);
});
