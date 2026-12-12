import { lstat, readFile } from "node:fs/promises";
import path from "node:path";

import { comparisonCandidate } from "../adapters/registry.ts";
import type { InventoryReport } from "../contracts/inventory.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import { EXIT_CODE } from "../contracts/result.ts";
import type { Operation } from "./command.ts";
import { tracePackageScript } from "./script-trace.ts";
import type { ScriptStep } from "./script-trace.ts";

const actionFor = (
  step: ScriptStep
): InventoryReport["steps"][number]["action"] => {
  if (step.status !== "command") {
    return "review";
  }
  if (comparisonCandidate(step.command)) {
    return "compare";
  }
  if (/^(?:mise +exec +-- +)?rope +check(?: |$)/u.test(step.command)) {
    return "existing";
  }
  if (
    /^(?:bun +test|skillset +check|vitest +run|next +typegen)(?: |$)/u.test(
      step.command
    )
  ) {
    return "keep";
  }
  return "review";
};

/** Read only the selected root manifest. A declaration never supplies comparison evidence. */
export const inventory = async (
  cwd: string,
  script = "check"
): Promise<Operation<InventoryReport>> => {
  const file = path.join(cwd, "package.json");
  let manifest: unknown;
  try {
    const entry = await lstat(file);
    if (!entry.isFile()) {
      return { error: "Expected a regular package.json file.", ok: false };
    }
    manifest = JSON.parse(await readFile(file, "utf-8"));
  } catch {
    return {
      error:
        "Cannot read package.json. Run inventory in a directory with a valid JSON manifest.",
      ok: false,
    };
  }
  const trace = tracePackageScript(manifest, script);
  if (trace[0]?.status === "invalid" && trace[0].chain.length === 1) {
    return {
      error: `Invalid package.json. Expected a scripts object with a nonempty string for "${script}".`,
      ok: false,
    };
  }
  return {
    ok: true,
    value: {
      schemaVersion: SCHEMA_VERSION,
      script,
      steps: trace.map((step) => ({ ...step, action: actionFor(step) })),
    },
  };
};

export const inventoryExitCode = ({ steps }: InventoryReport) =>
  steps.some((step) => step.status !== "command" && step.status !== "opaque")
    ? EXIT_CODE.incomplete
    : EXIT_CODE.clean;
