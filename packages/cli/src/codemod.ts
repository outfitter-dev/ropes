import { codemod, codemodExitOutcome, EXIT_CODE } from "@ropes/core";
import type { CodemodMode } from "@ropes/core";
import { renderCodemod, renderCodemodJson } from "@ropes/core/render";

import { fail, print } from "./output.ts";

export interface CodemodCliOptions {
  readonly apply: boolean;
  readonly audit: boolean;
  readonly cwd: string;
  readonly dryRun: boolean;
  readonly json: boolean;
  readonly paths: readonly string[];
  readonly rule?: string | undefined;
}

export const codemodCommand = async (
  options: CodemodCliOptions
): Promise<number> => {
  if (options.rule === undefined || options.rule.trim() === "") {
    return fail(
      "codemod requires --rule <path-or-name> (e.g. .ropes/codemods/my-rule.yml).",
      options.json
    );
  }
  const activeModes = [options.apply, options.audit, options.dryRun].filter(
    Boolean
  ).length;
  if (activeModes > 1) {
    return fail(
      "Choose at most one of --dry-run, --apply, or --audit for codemod.",
      options.json
    );
  }
  let mode: CodemodMode = "dry-run";
  if (options.apply) {
    mode = "apply";
  } else if (options.audit) {
    mode = "audit";
  }
  const ran = await codemod({
    cwd: options.cwd,
    mode,
    paths: options.paths,
    ruleFile: options.rule,
  });
  if (!ran.ok) {
    return fail(ran.error, options.json);
  }
  print(options.json ? renderCodemodJson(ran.value) : renderCodemod(ran.value));
  return EXIT_CODE[codemodExitOutcome(ran.value)];
};
