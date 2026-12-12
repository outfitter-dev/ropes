import { comparisonCandidate } from "../adapters/registry.ts";
import type { InventoryReport } from "../contracts/inventory.ts";
import { INVENTORY_VERSION } from "../contracts/inventory.ts";
import { EXIT_CODE } from "../contracts/result.ts";
import type { Operation } from "./command.ts";
import { inventoryFile } from "./inventory-files.ts";
import { obligationsFor } from "./inventory-obligations.ts";
import { maxSteps, traceManifest } from "./script-trace.ts";
import type { ScriptStep, TraceEntry } from "./script-trace.ts";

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

const workspace =
  /^bun +(?:run +--cwd(?: +|=)(?<after>[\w@./+-]+)|--cwd(?: +|=)(?<before>[\w@./+-]+) +run) +(?<script>[\w@][\w@:.+-]*)$/u;

const parsedManifest = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Follow explicit directories only. A declaration never supplies comparison evidence. */
export const inventory = async (
  cwd: string,
  script = "check"
): Promise<Operation<InventoryReport>> => {
  const file = await inventoryFile(cwd, "", "package.json");
  if (!file) {
    return { error: "Cannot read a regular package.json file.", ok: false };
  }
  const trace = traceManifest(parsedManifest(file.text), script, "", []);
  if (trace[0]?.step.status === "invalid" && trace[0].step.chain.length === 1) {
    return {
      error: `Invalid package.json. Expected a scripts object with a nonempty string for "${script}".`,
      ok: false,
    };
  }

  const steps: InventoryReport["steps"][number][] = [];
  const expand = async (
    directory: string,
    entries: readonly TraceEntry[],
    inherited: readonly string[]
  ): Promise<void> => {
    const source = directory ? `${directory}/package.json` : "package.json";
    for (const { step, preHook } of entries) {
      const hooks =
        preHook && !inherited.includes(source)
          ? [...inherited, source]
          : inherited;
      if (steps.length >= maxSteps) {
        if (steps.length === maxSteps) {
          steps.push({
            action: "review",
            chain: step.chain,
            command: "",
            status: "limit",
          });
        }
        return;
      }
      const call =
        step.status === "opaque"
          ? workspace.exec(step.command)?.groups
          : undefined;
      const target = call?.after ?? call?.before;
      if (target !== undefined && call?.script !== undefined) {
        // Read only children reached before the shared step limit.
        const child = await inventoryFile(
          cwd,
          directory,
          `${target}/package.json`
        );
        if (!child) {
          steps.push({ ...step, action: "review", status: "invalid" });
          continue;
        }
        const nested = traceManifest(
          parsedManifest(child.text),
          call.script,
          child.directory,
          step.chain
        );
        // Finish the nested script before the next caller command.
        await expand(child.directory, nested, hooks);
      } else {
        // Wrapper reads must also stop at the shared step limit.
        const hints = await obligationsFor(cwd, directory, step, hooks);
        steps.push({ ...step, ...hints, action: actionFor(step) });
      }
    }
  };
  await expand("", trace, []);
  return {
    ok: true,
    value: { schemaVersion: INVENTORY_VERSION, script, steps },
  };
};

export const inventoryExitCode = ({ steps }: InventoryReport) =>
  steps.some((step) => step.status !== "command" && step.status !== "opaque")
    ? EXIT_CODE.incomplete
    : EXIT_CODE.clean;
