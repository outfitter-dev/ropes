import type { AllowedCode, RanCode } from "../../../replaced.ts";
import { hasLeave } from "./authorization.ts";
import type { ScriptReader } from "./names.ts";
import {
  activeNestedScripts,
  loadedBy,
  nestedRefusal,
  scopedExtensions,
  settingRefusal,
} from "./refusals.ts";
import { runnerIn } from "./source.ts";
import type { Rules } from "./source.ts";

interface Runner {
  readonly file: string;
  readonly table: Rules;
}

export interface CodeSetup {
  readonly entries: readonly string[];
  readonly nestedScripts: readonly string[];
  readonly reason?: string;
  readonly runner?: Runner;
}

/** Resolves every direct code entry before the native runner can start. */
export const inspectCode = async (
  root: string,
  nested: readonly string[],
  reader: ScriptReader | undefined,
  allowed: AllowedCode
): Promise<CodeSetup> => {
  const runner = await runnerIn(root, reader);
  let entries: Awaited<ReturnType<typeof scopedExtensions>> = {
    files: [],
    ok: true,
  };
  if (runner !== undefined) {
    entries = await scopedExtensions(root, runner.file, runner.table, allowed);
  }
  const nestedScripts = activeNestedScripts(nested);
  const issues = [
    runner === undefined
      ? undefined
      : settingRefusal(
          runner.file,
          runner.table,
          hasLeave(allowed, "extensions")
        ),
    nestedRefusal(nested, hasLeave(allowed, "config")),
    entries.ok ? undefined : entries.reason,
  ];
  const reason = issues.find((issue) => issue !== undefined);
  return {
    entries: entries.ok ? entries.files : [],
    nestedScripts,
    ...(reason === undefined ? {} : { reason }),
    ...(runner === undefined ? {} : { runner }),
  };
};

export const extensionRuns = (
  runner: Runner | undefined,
  entries: readonly string[]
): RanCode[] => {
  if (entries.length > 0) {
    return entries.map((file) => ({ file, kind: "extensions" }));
  }
  return runner !== undefined && loadedBy(runner.table).length > 0
    ? [{ file: runner.file, kind: "extensions" }]
    : [];
};
