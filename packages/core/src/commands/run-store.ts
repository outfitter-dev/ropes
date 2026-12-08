import { randomBytes } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import { enclosingCheckout } from "../config/root.ts";
import type { RunListEntry, StoredRunRecord } from "../contracts/inspect.ts";
import {
  RUN_STORE_SCHEMA_VERSION,
  StoredRunRecordSchema,
} from "../contracts/inspect.ts";
import type { Result } from "../contracts/result.ts";
import { encodeResult } from "../contracts/wire.ts";
import {
  isOutsideCheckout,
  resolveRunsDir,
  sha256Hex,
} from "./run-store-path.ts";

export { resolveRunsDir } from "./run-store-path.ts";

export const DEFAULT_RUN_RETENTION = 20;

const VALID_RUN_ID = /^[0-9a-f]{12}$/u;

export interface RunStoreOptions {
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly maxRuns?: number | undefined;
  readonly now?: (() => Date) | undefined;
}

export type SaveRunOutcome =
  | { readonly ok: true; readonly path: string; readonly runId: string }
  | { readonly notice: string; readonly ok: false };

/** Deterministic 12-hex content ID for a wire-encoded Result. */
export const runIdOf = (result: Result): string => {
  const { runId: _ignored, ...withoutId } = result;
  return sha256Hex(JSON.stringify(encodeResult(withoutId))).slice(0, 12);
};

const readStoredFile = async (
  filePath: string
): Promise<StoredRunRecord | null> => {
  try {
    const info = await lstat(filePath).catch(() => null);
    if (info === null || !info.isFile()) {
      return null;
    }
    const parsed = StoredRunRecordSchema.safeParse(
      JSON.parse(await Bun.file(filePath).text())
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

const STORED_RUN_FILE = /^(?:\d{8}-)?[0-9a-f]{12}\.json$/u;

interface StoredFileEntry {
  readonly fileName: string;
  readonly record: StoredRunRecord;
}

const readAllEntries = async (dir: string): Promise<StoredFileEntry[]> => {
  const entries = await readdir(dir).catch((): string[] => []);
  const jsonFiles = entries.filter((name) => STORED_RUN_FILE.test(name));
  const loaded = await Promise.all(
    jsonFiles.map(async (fileName) => {
      const record = await readStoredFile(path.join(dir, fileName));
      return record === null ? null : { fileName, record };
    })
  );
  return loaded
    .filter((entry): entry is StoredFileEntry => entry !== null)
    .toSorted(
      (a, b) =>
        b.record.sequence - a.record.sequence ||
        b.record.recordedAt.localeCompare(a.record.recordedAt) ||
        b.fileName.localeCompare(a.fileName)
    );
};

const readAllRecords = async (dir: string): Promise<StoredRunRecord[]> => {
  const entries = await readAllEntries(dir);
  return entries.map((entry) => entry.record);
};

/**
 * Atomically persists an immutable run report outside the checkout and prunes
 * older runs beyond the bounded retention window. Never throws or alters verdicts.
 */
export const saveRunReport = async (
  result: Result,
  options: RunStoreOptions = {}
): Promise<SaveRunOutcome> => {
  const resolved = await resolveRunsDir(result.plan.root, options.env);
  if (!resolved.ok) {
    return {
      notice: `Run report was not saved: ${resolved.reason}.`,
      ok: false,
    };
  }
  const runId = runIdOf(result);
  const { runId: _ignored, ...withoutId } = result;
  const maxRuns = Math.max(1, options.maxRuns ?? DEFAULT_RUN_RETENTION);
  const recordedAt = (options.now?.() ?? new Date()).toISOString();
  try {
    await mkdir(resolved.dir, { mode: 0o700, recursive: true });
    await chmod(resolved.dir, 0o700);
    const safeAfterMkdir = await isOutsideCheckout(
      await enclosingCheckout(resolved.canonicalRoot),
      resolved.dir
    );
    if (!safeAfterMkdir) {
      return {
        notice:
          "Run report was not saved: target directory resolved inside the repository checkout.",
        ok: false,
      };
    }
    const existing = await readAllEntries(resolved.dir);
    let nextSequence = (existing[0]?.record.sequence ?? 0) + 1;
    let fileName = `${String(nextSequence).padStart(8, "0")}-${runId}.json`;
    const existingNames = new Set(existing.map((entry) => entry.fileName));
    while (existingNames.has(fileName)) {
      nextSequence += 1;
      fileName = `${String(nextSequence).padStart(8, "0")}-${runId}.json`;
    }
    const record: StoredRunRecord = {
      recordedAt,
      result: encodeResult({ ...withoutId, runId }),
      root: resolved.canonicalRoot,
      runId,
      schemaVersion: RUN_STORE_SCHEMA_VERSION,
      sequence: nextSequence,
    };
    const finalPath = path.join(resolved.dir, fileName);
    const tempPath = path.join(
      resolved.dir,
      `.tmp-${runId}-${process.pid}-${Date.now()}-${randomBytes(4).toString("hex")}.tmp`
    );
    try {
      await writeFile(tempPath, `${JSON.stringify(record)}\n`, {
        encoding: "utf-8",
        flag: "wx",
        mode: 0o600,
      });
      await rename(tempPath, finalPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => {
        // Best-effort cleanup of temp file.
      });
      throw error;
    }
    const after = await readAllEntries(resolved.dir);
    const stale = after
      .slice(maxRuns)
      .filter((item) => item.fileName !== fileName);
    await Promise.all(
      stale.map((item) =>
        rm(path.join(resolved.dir, item.fileName), {
          force: true,
        }).catch(() => {
          // Best-effort retention pruning.
        })
      )
    );
    return { ok: true, path: finalPath, runId };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { notice: `Run report was not saved: ${detail}.`, ok: false };
  }
};

/** Lists saved runs for this worktree, newest first. */
export const listRunReports = async (
  worktreeRoot: string,
  options: RunStoreOptions = {}
): Promise<
  | { readonly ok: true; readonly runs: readonly RunListEntry[] }
  | { readonly error: string; readonly ok: false }
> => {
  const resolved = await resolveRunsDir(worktreeRoot, options.env);
  if (!resolved.ok) {
    return { error: resolved.reason, ok: false };
  }
  const records = await readAllRecords(resolved.dir);
  const runs: RunListEntry[] = records.map((record) => ({
    findings: record.result.steps.reduce(
      (sum, step) => sum + step.findings.length,
      0
    ),
    incomplete: record.result.steps.filter(
      (step) => step.status === "incomplete"
    ).length,
    outcome: record.result.outcome,
    recordedAt: record.recordedAt,
    runId: record.runId,
    selectedPaths: record.result.plan.paths.length,
  }));
  return { ok: true, runs };
};

/** Loads a specific run ID or worktree-scoped `latest` report read-only. */
export const loadRunReport = async (
  worktreeRoot: string,
  target: string,
  options: RunStoreOptions = {}
): Promise<
  | { readonly ok: true; readonly record: StoredRunRecord }
  | { readonly error: string; readonly ok: false }
> => {
  const resolved = await resolveRunsDir(worktreeRoot, options.env);
  if (!resolved.ok) {
    return { error: resolved.reason, ok: false };
  }
  if (target === "latest") {
    const records = await readAllRecords(resolved.dir);
    const [newest] = records;
    if (newest === undefined) {
      return {
        error:
          "no saved runs exist for this worktree yet. Run `rope check` first.",
        ok: false,
      };
    }
    return { ok: true, record: newest };
  }
  if (!VALID_RUN_ID.test(target)) {
    return {
      error: `invalid run id "${target}". Pass "latest" or a 12-character hex run id from \`rope check\`.`,
      ok: false,
    };
  }
  const records = await readAllRecords(resolved.dir);
  const record = records.find((entry) => entry.runId === target) ?? null;
  if (record === null) {
    return {
      error: `run "${target}" was not found for this worktree.`,
      ok: false,
    };
  }
  return { ok: true, record };
};
