import { EXIT_CODE, inspect } from "@ropes/core";
import {
  renderInspect,
  renderInspectJson,
  renderRunList,
} from "@ropes/core/render";

import { fail, print } from "./output.ts";

export interface InspectCliOptions {
  readonly adapter?: string | undefined;
  readonly cwd: string;
  readonly file?: string | undefined;
  readonly json: boolean;
  readonly list: boolean;
  readonly paths: readonly string[];
  readonly planOnly: boolean;
  readonly rule?: string | undefined;
}

export const inspectCommand = async (
  options: InspectCliOptions
): Promise<number> => {
  if (options.paths.length > 1) {
    return fail(
      "inspect takes at most one run id (`latest` or a 12-character hex id).",
      options.json
    );
  }
  const ran = await inspect({
    adapter: options.adapter,
    cwd: options.cwd,
    file: options.file,
    list: options.list,
    planOnly: options.planOnly,
    rule: options.rule,
    runId: options.paths[0],
  });
  if (!ran.ok) {
    return fail(ran.error, options.json);
  }
  if (ran.value.kind === "list") {
    print(
      options.json
        ? JSON.stringify({ runs: ran.value.runs }, null, 2)
        : renderRunList(ran.value.runs)
    );
    return EXIT_CODE.clean;
  }
  print(
    options.json
      ? renderInspectJson(ran.value.report)
      : renderInspect(ran.value.report)
  );
  return EXIT_CODE.clean;
};
