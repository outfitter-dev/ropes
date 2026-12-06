import { exitCodeOf, init } from "@ropes/core";
import type { FixReport, ReadRequest } from "@ropes/core";
import { renderFix, renderFixJson } from "@ropes/core/render";

import { fail, print } from "./output.ts";

const WRITE = "\n\nRun `rope init --yes` to write this setup.";
const HELD =
  "\n\nNothing was written, because this setup would not end clean. Fix what is reported above, then run `rope init --yes`.";

/** What to do next, when the run only showed the setup. */
const hintFor = (report: FixReport): string => {
  if (!report.dryRun || report.changed.length === 0) {
    return "";
  }
  return report.result.outcome === "clean" ? WRITE : HELD;
};

export const initialize = async (
  request: ReadRequest,
  values: { readonly "dry-run"?: boolean; readonly yes?: boolean },
  json: boolean
): Promise<number> => {
  if (request.paths.length > 0) {
    return fail(
      "init sets up the whole repository, so it takes no paths.",
      json
    );
  }
  const ran = await init({
    cwd: request.cwd,
    dryRun: values["dry-run"] === true,
    strict: request.strict === true,
    yes: values.yes === true,
  });
  if (!ran.ok) {
    return fail(ran.error, json);
  }
  const report = ran.value;
  print(json ? renderFixJson(report) : renderFix(report) + hintFor(report));
  return exitCodeOf(report.result);
};
