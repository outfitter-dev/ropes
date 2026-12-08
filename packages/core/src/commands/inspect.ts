import { discoverRoot } from "../config/root.ts";
import type {
  InspectFilter,
  InspectReport,
  RunListEntry,
} from "../contracts/inspect.ts";
import { sliceRunReport } from "../contracts/inspect.ts";
import type { Operation } from "./command.ts";
import { describeRootError } from "./errors.ts";
import { listRunReports, loadRunReport } from "./run-store.ts";
import type { RunStoreOptions } from "./run-store.ts";

export interface InspectRequest {
  readonly adapter?: string | undefined;
  readonly cwd: string;
  readonly file?: string | undefined;
  readonly list?: boolean | undefined;
  readonly planOnly?: boolean | undefined;
  readonly rule?: string | undefined;
  readonly runId?: string | undefined;
}

export type InspectResult =
  | { readonly kind: "list"; readonly runs: readonly RunListEntry[] }
  | { readonly kind: "report"; readonly report: InspectReport };

/**
 * Read-only inspection of out-of-tree run reports saved for the current
 * worktree. Never invokes engines or writes files.
 */
export const runInspect = async (
  request: InspectRequest,
  options: RunStoreOptions = {}
): Promise<Operation<InspectResult>> => {
  const found = await discoverRoot(request.cwd);
  if (!found.ok) {
    return { error: describeRootError(found.error), ok: false };
  }
  const { root } = found.value;
  if (request.list === true) {
    const listed = await listRunReports(root, options);
    if (!listed.ok) {
      return { error: listed.error, ok: false };
    }
    return { ok: true, value: { kind: "list", runs: listed.runs } };
  }
  const target = request.runId ?? "latest";
  const loaded = await loadRunReport(root, target, options);
  if (!loaded.ok) {
    return { error: loaded.error, ok: false };
  }
  const filter: InspectFilter = {
    ...(request.adapter === undefined ? {} : { adapter: request.adapter }),
    ...(request.file === undefined ? {} : { file: request.file }),
    ...(request.planOnly === true ? { planOnly: true } : {}),
    ...(request.rule === undefined ? {} : { rule: request.rule }),
  };
  return {
    ok: true,
    value: { kind: "report", report: sliceRunReport(loaded.record, filter) },
  };
};
