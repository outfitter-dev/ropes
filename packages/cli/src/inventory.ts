import { inventory, inventoryExitCode } from "@ropes/core";

import { fail, print } from "./output.ts";

export const inventoryCommand = async (
  cwd: string,
  names: readonly string[],
  json: boolean
): Promise<number> => {
  const [name] = names;
  if (
    names.length > 1 ||
    (name !== undefined && !/^[\w@][\w@:.+-]*$/u.test(name))
  ) {
    return fail("Usage: rope inventory [script] [--json]", json);
  }
  const ran = await inventory(cwd, name);
  if (!ran.ok) {
    return fail(ran.error, json);
  }
  const { steps, script } = ran.value;
  const labels = {
    compare: "comparison candidate",
    existing: "existing Ropes check",
    keep: "keep external",
    review: "review unresolved",
  };
  print(
    json
      ? JSON.stringify(ran.value, null, 2)
      : [
          `package.json · ${script} · declarations only, no coverage established`,
          ...steps.flatMap(
            ({ action, chain, command, obligations, status }, index) => [
              `${index + 1}. ${chain.join(" > ")} [${labels[action]} · ${status}] ${JSON.stringify(command)}`,
              ...(obligations ?? []).map(
                ({ kind, line, source }) =>
                  `   ${kind} (${source}${line === undefined ? "" : `:${line}`})`
              ),
            ]
          ),
        ].join("\n")
  );
  return inventoryExitCode(ran.value);
};
