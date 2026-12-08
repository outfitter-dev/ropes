import { access, constants } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import type {
  CodemodEngineInput,
  CodemodOccurrence,
  CodemodReport,
} from "../../contracts/codemod.ts";
import { CODEMOD_SCHEMA_VERSION } from "../../contracts/codemod.ts";
import { exec } from "../exec.ts";

const MatchSchema = z.object({
  file: z.string().min(1),
  message: z.string().optional(),
  range: z.object({
    start: z.object({
      column: z.number().int().nonnegative(),
      line: z.number().int().nonnegative(),
    }),
  }),
  replacement: z.string().optional(),
  ruleId: z.string().min(1),
});

const MatchesSchema = z.array(MatchSchema);

export const incompleteReport = (
  input: CodemodEngineInput,
  reason: string
): CodemodReport => ({
  changed: [],
  matched: 0,
  mode: input.mode,
  occurrences: [],
  outcome: "incomplete",
  reason,
  remaining: 0,
  ruleFile: input.ruleFile,
  schemaVersion: CODEMOD_SCHEMA_VERSION,
  skipped: 0,
  transformed: 0,
});

const normalizeRel = (root: string, rawFile: string): string => {
  const rel = path.isAbsolute(rawFile) ? path.relative(root, rawFile) : rawFile;
  return rel.replaceAll("\\", "/").replace(/^\.\//u, "");
};

export const scanRule = async (
  binary: string,
  root: string,
  rulePath: string,
  paths: readonly string[]
): Promise<
  | { readonly occurrences: readonly CodemodOccurrence[]; readonly ok: true }
  | { readonly ok: false; readonly reason: string }
> => {
  if (paths.length === 0) {
    return { occurrences: [], ok: true };
  }
  const readChecks = await Promise.all(
    paths.map(async (file) => {
      try {
        await access(path.join(root, file), constants.R_OK);
        return null;
      } catch {
        return file;
      }
    })
  );
  const unreadable = readChecks.find((file) => file !== null);
  if (unreadable !== undefined) {
    return {
      ok: false,
      reason: `cannot read selected file "${unreadable}" for codemod scan`,
    };
  }
  let ran: Awaited<ReturnType<typeof exec>>;
  try {
    ran = await exec(
      [binary, "scan", "--rule", rulePath, "--json=compact", "--", ...paths],
      root
    );
  } catch {
    return { ok: false, reason: `${binary} is not on PATH` };
  }
  if (ran.exitCode > 1) {
    return {
      ok: false,
      reason: ran.stderr.trim() || `${binary} exited with code ${ran.exitCode}`,
    };
  }
  const trimmed = ran.stdout.trim();
  if (trimmed === "") {
    return ran.exitCode === 0
      ? { occurrences: [], ok: true }
      : {
          ok: false,
          reason: ran.stderr.trim() || `${binary} produced no JSON`,
        };
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch (error) {
    return {
      ok: false,
      reason: `invalid JSON from codemod engine: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const parsed = MatchesSchema.safeParse(decoded);
  if (!parsed.success) {
    return { ok: false, reason: "codemod engine JSON did not match schema" };
  }
  const occurrences: CodemodOccurrence[] = parsed.data.map((item) => ({
    column: item.range.start.column + 1,
    file: normalizeRel(root, item.file),
    fixable: item.replacement !== undefined,
    line: item.range.start.line + 1,
    message: item.message ?? item.ruleId,
    ...(item.replacement === undefined
      ? {}
      : { replacement: item.replacement }),
    ruleId: item.ruleId,
  }));
  return { occurrences, ok: true };
};
