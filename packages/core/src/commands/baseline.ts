import { createHash } from "node:crypto";
import path from "node:path";

import {
  BASELINE_FILE,
  BASELINE_VERSION,
  BaselineFileSchema,
  PROJECT_BASELINE_VERSION,
  parseRecordedKey,
} from "../contracts/baseline.ts";
import type { Baseline } from "../contracts/baseline.ts";
import { toolOwned } from "../contracts/enforcement.ts";
import type { Operation } from "./command.ts";

const fail = (problem: string): Operation<never> => ({
  error: `${BASELINE_FILE}: ${problem}`,
  ok: false,
});

/** A problem with one rule key, or nothing when a record may hold it. */
const keyProblem = (key: string): string | undefined => {
  const { rule } = parseRecordedKey(key);
  const slash = rule.indexOf("/");
  if (slash <= 0 || slash === rule.length - 1) {
    return `"${key}" is not a rule. Use <tool>/<rule>, as a finding prints them.`;
  }
  return toolOwned(rule.slice(slash + 1))
    ? undefined
    : `"${key}" cannot be recorded. A file a tool could not read and a report Ropes makes itself always block.`;
};

/** Why a record cannot name this path, or nothing when it can. */
export const pathProblem = (file: string): string | undefined =>
  path.posix.isAbsolute(file) ||
  /^[A-Za-z]:/u.test(file) ||
  file.includes("\\") ||
  file.split("/").some((part) => part === ".." || part === "." || part === "")
    ? `"${file}" is not a path inside the repository. Use a path relative to the root, with forward slashes.`
    : undefined;

const validateParsed = (
  entries: Readonly<Record<string, Readonly<Record<string, number>>>>,
  maxLinesCeilings: Readonly<Record<string, number>> | undefined
): string | undefined => {
  for (const [recorded, rules] of Object.entries(entries)) {
    const problem =
      pathProblem(recorded) ??
      Object.keys(rules)
        .map(keyProblem)
        .find((found) => found !== undefined);
    if (problem !== undefined) {
      return problem;
    }
  }
  for (const recorded of Object.keys(maxLinesCeilings ?? {})) {
    const problem = pathProblem(recorded);
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
};

/**
 * Reads the committed record of unfixed findings. No file is no record. A
 * file that cannot be read as this version is an error, never a guess: the
 * record decides which findings block.
 */
export const readBaseline = async (
  root: string
): Promise<Operation<Baseline | undefined>> => {
  let text = "";
  try {
    const file = Bun.file(path.join(root, BASELINE_FILE));
    if (!(await file.exists())) {
      return { ok: true, value: undefined };
    }
    text = await file.text();
  } catch (error) {
    return fail(
      `the file could not be read. ${error instanceof Error ? error.message : String(error)}`
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("this is not JSON.");
  }
  const version =
    typeof data === "object" && data !== null && "version" in data
      ? data.version
      : undefined;
  if (version !== BASELINE_VERSION && version !== PROJECT_BASELINE_VERSION) {
    return fail(
      `this Ropes reads versions ${BASELINE_VERSION} and ${PROJECT_BASELINE_VERSION} of the record, and the file states ${JSON.stringify(version) ?? "none"}.`
    );
  }
  const parsed = BaselineFileSchema.safeParse(data);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    const where = issue?.path.join(".") ?? "";
    return fail(
      `${where === "" ? "" : `${where}: `}${issue?.message ?? "unreadable"}. A count is a whole number of 1 or more.`
    );
  }
  const problem = validateParsed(
    parsed.data.entries,
    parsed.data.ceilings?.["max-lines"]
  );
  if (problem !== undefined) {
    return fail(problem);
  }
  return {
    ok: true,
    value: {
      ...(parsed.data.ceilings === undefined
        ? {}
        : { ceilings: parsed.data.ceilings }),
      entries: new Map(Object.entries(parsed.data.entries)),
      file: BASELINE_FILE,
      sha256: createHash("sha256").update(text).digest("hex"),
    },
  };
};
