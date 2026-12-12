import { comparisonCandidate } from "../adapters/registry.ts";
import type { InventoryReport, ScriptStep } from "../contracts/inventory.ts";
import { inventoryFile } from "./inventory-files.ts";

type Obligation = NonNullable<
  InventoryReport["steps"][number]["obligations"]
>[number];

const addWrapperHints = (hints: Obligation[], source: string, text: string) => {
  let pipeline = false;
  let captured: string | undefined;
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    if (/^rope +check(?: [^|]*)?\|(?!\|)/u.test(line)) {
      hints.push({ kind: "report", line: index + 1, source });
      pipeline = true;
      captured = undefined;
      continue;
    }
    if (pipeline) {
      captured = /^(?<name>\w+)=\("\$\{PIPESTATUS\[@\]\}"\)$/u.exec(line)
        ?.groups?.name;
      pipeline = false;
      continue;
    }
    if (captured !== undefined && !line.startsWith("printf ")) {
      const exit = /^exit +"?\$\{(?<name>\w+)\[0\]\}"?$/u.exec(line);
      if (exit?.groups?.name === captured) {
        hints.push({ kind: "preserve-exit", line: index + 1, source });
      }
      captured = undefined;
    }
  }
};

/** Review hints only. Never evaluate a reporter or infer that a pipeline succeeds. */
export const obligationsFor = async (
  root: string,
  directory: string,
  step: ScriptStep
) => {
  const obligations: Obligation[] = [];
  const { chain, command, status } = step;
  const parent = chain.at(-2)?.split("/").at(-1);
  const name = chain.at(-1)?.split("/").at(-1);
  if (
    (parent !== undefined && name === `pre${parent}`) ||
    /^rm +-rf +/u.test(command) ||
    (/^tsc +(?:-p|--project) +/u.test(command) &&
      !comparisonCandidate(command)) ||
    /^next +typegen(?: |$)/u.test(command)
  ) {
    obligations.push({
      kind: "prepare",
      source: directory ? `${directory}/package.json` : "package.json",
    });
  }
  const wrapper =
    /^(?:(?:bash|sh) +|(?=[^ ]*\/))(?<wrapper>[\w@./+-]+\.sh)(?: |$)/u.exec(
      command
    )?.groups?.wrapper;
  if (status === "command" && wrapper !== undefined) {
    const file = await inventoryFile(root, directory, wrapper);
    if (file) {
      addWrapperHints(obligations, file.source, file.text);
    }
  }
  return obligations.length ? { obligations } : {};
};
