import path from "node:path";

import {
  BASELINE_FILE,
  BASELINE_VERSION,
  PROJECT_BASELINE_VERSION,
  parseRecordedKey,
} from "../contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../contracts/baseline.ts";
import type { RopesConfig } from "../contracts/config.ts";
import { unifiedDiff } from "../render/diff.ts";
import { blocked } from "./baseline-paths.ts";
import type { Operation } from "./command.ts";
import type { SettledCeilings } from "./line-count.ts";

/** The older version stays as long as nothing in the record needs the newer. */
const versionOf = (entries: Record<string, Recorded>) =>
  Object.values(entries).some((rules) =>
    Object.keys(rules).some(
      (key) => parseRecordedKey(key).project !== undefined
    )
  )
    ? PROJECT_BASELINE_VERSION
    : BASELINE_VERSION;

/** Always compare against the checkout, including its existing line endings. */
const emit = async (
  target: string,
  entries: Record<string, Recorded>,
  ceilings: CeilingsRecord | undefined,
  output: string | undefined
): Promise<string> => {
  const handle = Bun.file(target);
  const before = (await handle.exists()) ? await handle.text() : "";
  const version = versionOf(entries);
  const body =
    ceilings === undefined
      ? { entries, version }
      : { ceilings, entries, version };
  const json = `${JSON.stringify(body, null, 2)}\n`;
  const crlf =
    before.includes("\r\n") && !before.replaceAll("\r\n", "").includes("\n");
  const text = crlf ? json.replaceAll("\n", "\r\n") : json;
  if (output !== undefined) {
    await Bun.write(output, text);
  }
  return unifiedDiff(BASELINE_FILE, before, text);
};

/** `emit`, with a file that cannot be read or written as a refusal. */
export const emitted = async (
  target: string,
  entries: Record<string, Recorded>,
  settled: SettledCeilings,
  on: {
    readonly config: RopesConfig;
    readonly previewRoot: string | undefined;
    readonly same: boolean;
    readonly write: boolean;
  }
): Promise<
  Operation<{ diff: string; written: boolean; reproject: boolean }>
> => {
  if (on.same) {
    return { ok: true, value: { diff: "", reproject: false, written: false } };
  }
  try {
    // Changed ceilings feed the second setup pass. Only materialize the
    // proposed record in the disposable copy, under the same write guards.
    const changed = settled.lowered > 0 || settled.dropped.length > 0;
    let output = on.write ? target : undefined;
    if (changed && on.previewRoot !== undefined) {
      output = path.join(on.previewRoot, BASELINE_FILE);
      const problem = await blocked(on.previewRoot, output, on.config);
      if (problem !== undefined) {
        return { error: problem, ok: false };
      }
    }
    const diff = await emit(target, entries, settled.ceilings, output);
    return {
      ok: true,
      value: {
        diff,
        reproject: changed && output !== undefined,
        written: output === target,
      },
    };
  } catch (error) {
    return {
      error: `${BASELINE_FILE} could not be read or written. ${error instanceof Error ? error.message : String(error)}`,
      ok: false,
    };
  }
};
