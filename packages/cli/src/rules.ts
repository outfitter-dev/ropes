import { EXIT_CODE, rules, rulesAdopt, rulesBaseline } from "@ropes/core";
import type { ReadRequest } from "@ropes/core";
import { renderAdopt, renderBaseline, renderRules } from "@ropes/core/render";

import { fail, print } from "./output.ts";

const baseline = async (
  request: ReadRequest,
  packs: readonly string[],
  values: {
    readonly "accept-new"?: boolean;
    readonly "dry-run"?: boolean;
    readonly yes?: boolean;
  },
  json: boolean
): Promise<number> => {
  if (packs.length > 0 || values["dry-run"] === true) {
    return fail(
      "rope rules baseline records the whole repository. It takes --yes and --accept-new.",
      json
    );
  }
  const ran = await rulesBaseline({
    ...request,
    acceptNew: values["accept-new"] === true,
    paths: [],
    yes: values.yes === true,
  });
  if (!ran.ok) {
    return fail(ran.error, json);
  }
  print(json ? JSON.stringify(ran.value, null, 2) : renderBaseline(ran.value));
  if (ran.value.incomplete) {
    return EXIT_CODE.incomplete;
  }
  return ran.value.pending.length === 0 ? EXIT_CODE.clean : EXIT_CODE.findings;
};

export const rulesCommand = async (
  request: ReadRequest,
  values: {
    readonly "accept-new"?: boolean;
    readonly "dry-run"?: boolean;
    readonly yes?: boolean;
  },
  json: boolean
): Promise<number> => {
  const [action = "list", ...packs] = request.paths;
  if (values["accept-new"] === true && action !== "baseline") {
    return fail("--accept-new is only for rules baseline.", json);
  }
  if (action === "adopt") {
    const ran = await rulesAdopt({
      ...request,
      dryRun: values["dry-run"] === true,
      paths: packs,
      yes: values.yes === true,
    });
    if (!ran.ok) {
      return fail(ran.error, json);
    }
    print(json ? JSON.stringify(ran.value, null, 2) : renderAdopt(ran.value));
    return ran.value.stopped === undefined
      ? EXIT_CODE.clean
      : EXIT_CODE.findings;
  }
  if (action === "baseline") {
    return await baseline(request, packs, values, json);
  }
  if (action !== "list" || packs.length > 0) {
    return fail(
      "Use rope rules list, rope rules adopt [pack...] or rope rules baseline.",
      json
    );
  }
  if (values.yes === true || values["dry-run"] === true) {
    return fail(
      "--yes is only for rules adopt and rules baseline, and --dry-run for rules adopt.",
      json
    );
  }
  const ran = await rules({ ...request, paths: [] });
  if (!ran.ok) {
    return fail(ran.error, json);
  }
  print(
    json
      ? JSON.stringify(ran.value.report, null, 2)
      : renderRules(ran.value.report, ran.value.config, "rope")
  );
  return EXIT_CODE.clean;
};
