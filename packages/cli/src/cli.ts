#!/usr/bin/env bun
import {
  check,
  doctor,
  EXIT_CODE,
  exitCodeOf,
  fix,
  previewMigration,
  prepareRuntime,
  STANDALONE,
} from "@ropes/core";
import type { ReadRequest } from "@ropes/core";
import {
  doctorOutcome,
  renderDoctor,
  renderDoctorJson,
  renderFix,
  renderFixJson,
  renderHuman,
  renderJson,
  renderSummaryJson,
} from "@ropes/core/render";

import {
  allowedCode,
  COMMAND_FIRST,
  incompatibleOption,
  invocation,
} from "./args.ts";
import { migrationCommand } from "./cleanup.ts";
import { codemodCommand } from "./codemod.ts";
import { compareOptions, comparePaths } from "./compare.ts";
import { delegate } from "./delegate.ts";
import { showExplanation } from "./explain.ts";
import { HELP, version } from "./help.ts";
import { initialize } from "./initialize.ts";
import { inspectCommand } from "./inspect.ts";
import { inventoryCommand } from "./inventory.ts";
import { fail, print, runWithJq } from "./output.ts";
import { policy } from "./policy.ts";
import { presetCommand } from "./preset.ts";
import { rulesCommand } from "./rules.ts";
import { schema } from "./schema.ts";

const migrate = async (
  cwd: string,
  paths: readonly string[],
  json: boolean
): Promise<number> => {
  if (paths.length > 0) {
    return fail("migrate takes no paths.", json);
  }
  const ran = await previewMigration(cwd);
  return fail(ran.error, json);
};

const checkPaths = async (
  request: ReadRequest,
  json: boolean,
  options: { readonly summary: boolean; readonly verbose: boolean }
): Promise<number> => {
  const ran = await check(request);
  if (!ran.ok) {
    return fail(ran.error, json);
  }
  if (options.summary) {
    print(json ? renderSummaryJson(ran.value) : renderHuman(ran.value));
    return exitCodeOf(ran.value);
  }
  print(
    json
      ? renderJson(ran.value)
      : renderHuman(ran.value, { verbose: options.verbose })
  );
  return exitCodeOf(ran.value);
};

const dispatch = async (
  verb: string,
  request: ReadRequest,
  values: ReturnType<typeof invocation>["values"],
  json: boolean
): Promise<number> => {
  const { paths } = request;
  switch (verb) {
    case "explain": {
      return await showExplanation(
        request,
        json,
        values.trace === true,
        values.rule,
        values.verbose === true
      );
    }
    case "check": {
      return await checkPaths(request, json, {
        summary: values.summary === true,
        verbose: values.verbose === true,
      });
    }
    case "codemod": {
      return await codemodCommand({
        apply: values.apply === true,
        audit: values.audit === true,
        cwd: request.cwd,
        dryRun: values["dry-run"] === true,
        json,
        paths,
        rule: values.rule,
      });
    }
    case "compare": {
      const allowCode = allowedCode(values["allow-code"]);
      return await comparePaths(
        compareOptions(
          request,
          allowCode,
          values["require-adapter"],
          values["keep-gate"]
        ),
        json
      );
    }
    case "doctor": {
      const ran = await doctor({
        ...request,
        dryRun: values["dry-run"] === true,
        fix: values.fix === true,
      });
      if (!ran.ok) {
        return fail(ran.error, json);
      }
      print(
        json ? renderDoctorJson(ran.value) : renderDoctor(ran.value, "rope")
      );
      return EXIT_CODE[doctorOutcome(ran.value)];
    }
    case "fix": {
      const ran = await fix({ ...request, dryRun: values["dry-run"] === true });
      if (!ran.ok) {
        return fail(ran.error, json);
      }
      print(json ? renderFixJson(ran.value) : renderFix(ran.value));
      return exitCodeOf(ran.value.result);
    }
    case "init": {
      return await initialize(request, values, json);
    }
    case "inventory": {
      return await inventoryCommand(request.cwd, paths, json);
    }
    case "inspect": {
      return await inspectCommand({
        adapter: values.adapter,
        cwd: request.cwd,
        file: values.file,
        json,
        list: values.list === true,
        paths,
        planOnly: values.plan === true,
        rule: values.rule,
      });
    }
    case "policy": {
      return await policy(request, json);
    }
    case "migrate": {
      return await migrate(request.cwd, paths, json);
    }
    case "preset": {
      return await presetCommand(request, {
        dryRun: values["dry-run"] === true,
        json,
        yes: values.yes === true,
      });
    }
    case "rules": {
      return await rulesCommand(request, values, json);
    }
    case "schema": {
      return schema(paths, json);
    }
    default: {
      return fail(`unknown command "${verb}". Run rope --help.`, json);
    }
  }
};

const main = async (argv: readonly string[]): Promise<number> => {
  const { values, positionals } = invocation(argv);
  const [verb, ...paths] = positionals;
  if (values.version === true) {
    print(version(import.meta.filename));
    return EXIT_CODE.clean;
  }
  if (
    values.help !== true &&
    verb === undefined &&
    values["allow-code"] !== undefined
  ) {
    return fail(COMMAND_FIRST, values.json === true);
  }
  if (
    values.help !== true &&
    verb === undefined &&
    (values["keep-gate"] !== undefined ||
      values["require-adapter"] !== undefined ||
      values["require-staged"] === true)
  ) {
    return fail(
      incompatibleOption("", values) ?? "A command is required.",
      values.json === true || values.jq !== undefined
    );
  }
  if (values.help === true || verb === undefined) {
    print(HELP.trimEnd());
    return EXIT_CODE.clean;
  }
  const { jq } = values;
  const json = values.json === true || jq !== undefined;
  const optionProblem = incompatibleOption(verb, values);
  if (optionProblem !== undefined) {
    return fail(optionProblem, values.json === true);
  }
  const runVerb = async (): Promise<number> => {
    const migrationResult = await migrationCommand(verb, paths, values, json);
    if (migrationResult !== null) {
      return migrationResult;
    }
    const request = {
      ...(values.at === undefined ? {} : { at: values.at }),
      ...(values.changes === undefined ? {} : { changes: values.changes }),
      cwd: process.cwd(),
      paths,
      ...(values.rigging === true ? { rigging: true } : {}),
      ...(values["require-staged"] === true ? { requireStaged: true } : {}),
      strict: values.strict === true || process.env.CI === "true",
    };
    return await dispatch(verb, request, values, json);
  };
  return jq === undefined ? await runVerb() : await runWithJq(jq, runVerb);
};

const argv = process.argv.slice(2);
try {
  if (!(await prepareRuntime(process.argv, process.cwd()))) {
    process.exitCode =
      (STANDALONE ? null : await delegate(argv)) ?? (await main(argv));
  }
} catch (error) {
  const separator = argv.indexOf("--");
  const options = separator === -1 ? argv : argv.slice(0, separator);
  process.exitCode = fail(
    error instanceof Error ? error.message : String(error),
    options.includes("--json")
  );
}
