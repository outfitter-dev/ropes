import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import type { AllowedCode, CodeKind } from "../../../replaced.ts";

type EntryResult =
  | { readonly ok: true; readonly scoped: boolean }
  | { readonly ok: false; readonly reason: string };

export const hasLeave = (allowed: AllowedCode, kind: CodeKind): boolean =>
  allowed.has(kind) || allowed.files?.[kind] !== undefined;

export const isScoped = (allowed: AllowedCode, kind: CodeKind): boolean =>
  !allowed.has(kind) && allowed.files?.[kind] !== undefined;

const canonicalEntry = async (root: string, file: string): Promise<boolean> => {
  if (
    file === "" ||
    file.includes("\\") ||
    path.posix.isAbsolute(file) ||
    path.posix.normalize(file) !== file ||
    file === ".." ||
    file.startsWith("../")
  ) {
    return false;
  }
  try {
    const info = await lstat(path.join(root, file));
    if (!info.isFile() || info.isSymbolicLink()) {
      return false;
    }
    const [base, found] = await Promise.all([
      realpath(root),
      realpath(path.join(root, file)),
    ]);
    const relative = path.relative(base, found);
    return (
      relative !== "" &&
      !path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      relative.split(path.sep).join("/") === file
    );
  } catch {
    return false;
  }
};

/** Checks one direct code entry before any process can load it. */
export const authorizeEntry = async (
  root: string,
  file: string,
  kind: CodeKind,
  allowed: AllowedCode
): Promise<EntryResult> => {
  if (allowed.has(kind)) {
    return { ok: true, scoped: false };
  }
  const files = allowed.files?.[kind];
  if (files === undefined || !files.includes(file)) {
    return {
      ok: false,
      reason: `${file} is not allowed by the selected scoped ${kind} grant`,
    };
  }
  return (await canonicalEntry(root, file))
    ? { ok: true, scoped: true }
    : {
        ok: false,
        reason: `${file} must be a canonical regular nonsymlink file inside the repository`,
      };
};

export const authorizeEntries = async (
  root: string,
  files: readonly string[],
  kind: CodeKind,
  allowed: AllowedCode
): Promise<string | undefined> => {
  for (const file of files) {
    const leave = await authorizeEntry(root, file, kind, allowed);
    if (!leave.ok) {
      return leave.reason;
    }
  }
  return undefined;
};

/** A local custom-rule spelling and its canonical root-relative entry. */
export const localRuleEntry = (value: unknown): string | undefined => {
  if (typeof value !== "string" || !value.startsWith("./")) {
    return undefined;
  }
  const file = value.slice(2);
  return file !== "" && path.posix.normalize(file) === file ? file : undefined;
};
