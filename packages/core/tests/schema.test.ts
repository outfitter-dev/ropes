import { expect, test } from "bun:test";

import { createCommands } from "../src/commands/registry.ts";
import { OUTPUT_SCHEMAS } from "../src/commands/schema.ts";

test("every command that prints JSON has a schema, and nothing else does", () => {
  const commands = Object.keys(createCommands({ adapters: () => [] }));
  const documented = new Set(
    Object.keys(OUTPUT_SCHEMAS).map((name) => name.split(" ")[0])
  );
  // The CLI dispatches policy directly through the public core API.
  expect(OUTPUT_SCHEMAS["policy impact"]).toBeDefined();
  // `schema` prints JSON Schema itself, and `failure` is not a command.
  expect(documented).toEqual(
    new Set([
      ...commands.filter((name) => name !== "schema"),
      "inventory",
      "policy",
      "failure",
    ])
  );
});
