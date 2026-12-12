import { z } from "zod";

import { ROPES_FILE } from "../config/load.ts";
import { configJsonSchema } from "../config/schema.ts";
import { CleanupReportSchema } from "../contracts/cleanup.ts";
import { CompareReportSchema } from "../contracts/compare.ts";
import { DoctorReportSchema } from "../contracts/doctor.ts";
import { FailureSchema } from "../contracts/failure.ts";
import { FixReportSchema } from "../contracts/fix.ts";
import { InitReportSchema } from "../contracts/init.ts";
import { InventoryReportSchema } from "../contracts/inventory.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import { PolicyImpactSchema } from "../contracts/policy-impact.ts";
import { PresetReportSchema } from "../contracts/preset.ts";
import { RelocateReportSchema } from "../contracts/relocate.ts";
import { EXIT_CODE } from "../contracts/result.ts";
import {
  RulesAdoptReportSchema,
  RulesBaselineReportSchema,
  RulesReportSchema,
} from "../contracts/rules-report.ts";
import { CheckSummarySchema } from "../contracts/summary.ts";
import { WirePlanSchema, WireResultSchema } from "../contracts/wire.ts";
import type { Command } from "./command.ts";

/**
 * What each command prints on stdout with `--json`. `failure` is what any of
 * them prints on stderr when it could not run.
 */
export const OUTPUT_SCHEMAS: Readonly<Record<string, z.ZodType>> = {
  check: WireResultSchema,
  "check migration": CleanupReportSchema,
  "check summary": CheckSummarySchema,
  compare: CompareReportSchema,
  doctor: DoctorReportSchema,
  explain: WirePlanSchema,
  "explain migration": CleanupReportSchema,
  failure: FailureSchema,
  fix: FixReportSchema,
  init: InitReportSchema,
  inventory: InventoryReportSchema,
  "policy impact": PolicyImpactSchema,
  preset: PresetReportSchema,
  "preset add": FixReportSchema,
  "preset adopt": RelocateReportSchema,
  "preset eject": RelocateReportSchema,
  "preset list": PresetReportSchema,
  "preset update": FixReportSchema,
  rules: RulesReportSchema,
  "rules adopt": RulesAdoptReportSchema,
  "rules baseline": RulesBaselineReportSchema,
  "rules list": RulesReportSchema,
};

const NAMES: readonly string[] = Object.keys(OUTPUT_SCHEMAS).toSorted();

const outputSchema = (name: string) =>
  Object.hasOwn(OUTPUT_SCHEMAS, name) ? OUTPUT_SCHEMAS[name] : undefined;

/** The name that asks for the schema of the config file, not of an output. */
export const CONFIG_NAME = "config";

export const listRopesSchemas = () => ({
  commands: NAMES,
  files: [CONFIG_NAME],
  schemaVersion: SCHEMA_VERSION,
});

export const ropesSchema = (name: string) => {
  if (name === CONFIG_NAME) {
    return configJsonSchema(ROPES_FILE);
  }
  if (name === "init") {
    return z.toJSONSchema(FixReportSchema);
  }
  const schema = outputSchema(name);
  return schema === undefined ? undefined : z.toJSONSchema(schema);
};

const print = (value: unknown): string => JSON.stringify(value, null, 2);

const listing = (json: boolean): string =>
  json
    ? print({
        commands: NAMES,
        files: [CONFIG_NAME],
        schemaVersion: SCHEMA_VERSION,
      })
    : [
        "Run `rope schema <command>` for the JSON Schema of its --json output.",
        "",
        ...NAMES.map((name) => `  ${name}`),
        "",
        `Run \`rope schema ${CONFIG_NAME}\` for the JSON Schema of the Ropes config file.`,
      ].join("\n");

/**
 * `rope schema <command>` prints the JSON Schema of what that command prints
 * with `--json`, so a jq filter can be written without running it first. With
 * no command it lists the names. `rope schema config` prints the schema of
 * the config file instead. It reads nothing and runs nothing.
 */
export const schema: Command = (request) => {
  const name = request.paths.join(" ");
  if (name === "") {
    return Promise.resolve({
      exitCode: EXIT_CODE.clean,
      output: listing(request.json),
    });
  }
  if (name === CONFIG_NAME) {
    return Promise.resolve({
      exitCode: EXIT_CODE.clean,
      output: print(configJsonSchema()),
    });
  }
  const found = outputSchema(name);
  if (!found) {
    return Promise.resolve({
      error: `rope: no schema for "${name}". Run \`rope schema\` for the names.`,
      exitCode: EXIT_CODE.incomplete,
    });
  }
  return Promise.resolve({
    exitCode: EXIT_CODE.clean,
    output: print(z.toJSONSchema(found)),
  });
};
