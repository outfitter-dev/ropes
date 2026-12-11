import { expect, test } from "bun:test";

import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import { resolvePlan } from "../src/policy/resolve.ts";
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
