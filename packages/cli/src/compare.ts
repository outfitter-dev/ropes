import { compare, compareExitCode } from "@ropes/core";
import type { ReadRequest } from "@ropes/core";
import { renderCompare } from "@ropes/core/render";

import { fail, print } from "./output.ts";

export const comparePaths = async (
  request: ReadRequest,
  json: boolean
): Promise<number> => {
  const ran = await compare(request);
  if (!ran.ok) {
    return fail(ran.error, json);
  }
  print(json ? JSON.stringify(ran.value, null, 2) : renderCompare(ran.value));
  return compareExitCode(ran.value);
};
