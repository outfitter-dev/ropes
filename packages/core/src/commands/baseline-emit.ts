import { BASELINE_FILE, BASELINE_VERSION } from "../contracts/baseline.ts";
import type { CeilingsRecord, Recorded } from "../contracts/baseline.ts";
import { unifiedDiff } from "../render/diff.ts";
import type { Operation } from "./command.ts";

/** The change to the record as a diff, written when `write` asks. */
const emit = async (
  target: string,
  entries: Record<string, Recorded>,
  ceilings: CeilingsRecord | undefined,
  write: boolean
): Promise<{ diff: string; written: boolean }> => {
  const handle = Bun.file(target);
  const before = (await handle.exists()) ? await handle.text() : "";
  const body =
    ceilings === undefined
      ? { entries, version: BASELINE_VERSION }
      : { ceilings, entries, version: BASELINE_VERSION };
  const json = `${JSON.stringify(body, null, 2)}\n`;
  const crlf =
    before.includes("\r\n") && !before.replaceAll("\r\n", "").includes("\n");
  const text = crlf ? json.replaceAll("\n", "\r\n") : json;
  if (write) {
    await Bun.write(target, text);
  }
  return { diff: unifiedDiff(BASELINE_FILE, before, text), written: write };
};

/** `emit`, with a file that cannot be read or written as a refusal. */
export const emitted = async (
  target: string,
  entries: Record<string, Recorded>,
  ceilings: CeilingsRecord | undefined,
  on: { readonly same: boolean; readonly write: boolean }
): Promise<Operation<{ diff: string; written: boolean }>> => {
  if (on.same) {
    return { ok: true, value: { diff: "", written: false } };
  }
  try {
    return { ok: true, value: await emit(target, entries, ceilings, on.write) };
  } catch (error) {
    return {
      error: `${BASELINE_FILE} could not be read or written. ${error instanceof Error ? error.message : String(error)}`,
      ok: false,
    };
  }
};
