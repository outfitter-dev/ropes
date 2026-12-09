import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

const CONTEXT = 3;

interface DiffOp {
  readonly kind: " " | "+" | "-";
  readonly line: string;
}

/** Verifies a rewrite target is a regular file inside `root` with no extra links. */
export const isRegularWritable = async (
  root: string,
  file: string
): Promise<boolean> => {
  try {
    const target = path.join(root, file);
    const [base, location, info] = await Promise.all([
      realpath(root),
      realpath(target),
      lstat(target),
    ]);
    return (
      path.relative(base, location).split(path.sep).join("/") === file &&
      !file.startsWith("../") &&
      info.isFile() &&
      info.nlink === 1
    );
  } catch {
    return false;
  }
};

const lcsTable = (
  midOld: readonly string[],
  midNew: readonly string[]
): number[][] => {
  const rows = midOld.length;
  const cols = midNew.length;
  const dp: number[][] = Array.from({ length: rows + 1 }, () =>
    Array.from({ length: cols + 1 }, () => 0)
  );
  for (let i = rows - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (row === undefined || nextRow === undefined) {
      continue;
    }
    for (let j = cols - 1; j >= 0; j -= 1) {
      row[j] =
        midOld[i] === midNew[j]
          ? (nextRow[j + 1] ?? 0) + 1
          : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  return dp;
};

const commonBounds = (
  oldLines: readonly string[],
  newLines: readonly string[]
): { readonly prefix: number; readonly suffix: number } => {
  let prefix = 0;
  while (
    prefix < oldLines.length &&
    prefix < newLines.length &&
    oldLines[prefix] === newLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] ===
      newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return { prefix, suffix };
};

const computeOps = (
  oldLines: readonly string[],
  newLines: readonly string[]
): DiffOp[] => {
  const { prefix, suffix } = commonBounds(oldLines, newLines);
  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);
  const dp = lcsTable(midOld, midNew);
  const ops: DiffOp[] = oldLines
    .slice(0, prefix)
    .map((line) => ({ kind: " ", line }));
  let i = 0;
  let j = 0;
  while (i < midOld.length && j < midNew.length) {
    if (midOld[i] === midNew[j]) {
      ops.push({ kind: " ", line: midOld[i] ?? "" });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      ops.push({ kind: "-", line: midOld[i] ?? "" });
      i += 1;
    } else {
      ops.push({ kind: "+", line: midNew[j] ?? "" });
      j += 1;
    }
  }
  for (const line of midOld.slice(i)) {
    ops.push({ kind: "-", line });
  }
  for (const line of midNew.slice(j)) {
    ops.push({ kind: "+", line });
  }
  for (const line of oldLines.slice(oldLines.length - suffix)) {
    ops.push({ kind: " ", line });
  }
  return ops;
};

const span = (start: number, length: number): string =>
  `${length === 0 ? start : start + 1},${length}`;

/** Computes a deterministic unified diff with hunk coordinates and context. */
export const diffPair = (
  file: string,
  before: string,
  after: string
): string => {
  if (before === after) {
    return "";
  }
  const oldLines = before.replaceAll("\r\n", "\n").split("\n");
  const newLines = after.replaceAll("\r\n", "\n").split("\n");
  if (oldLines.at(-1) === "") {
    oldLines.pop();
  }
  if (newLines.at(-1) === "") {
    newLines.pop();
  }
  const ops = computeOps(oldLines, newLines);
  const oldOffsets = [0];
  const newOffsets = [0];
  for (const op of ops) {
    oldOffsets.push((oldOffsets.at(-1) ?? 0) + Number(op.kind !== "+"));
    newOffsets.push((newOffsets.at(-1) ?? 0) + Number(op.kind !== "-"));
  }
  const ranges: [number, number][] = [];
  for (const [index, op] of ops.entries()) {
    if (op.kind !== " ") {
      const start = Math.max(0, index - CONTEXT);
      const end = Math.min(ops.length, index + CONTEXT + 1);
      const last = ranges.at(-1);
      if (last !== undefined && start <= last[1]) {
        last[1] = end;
      } else {
        ranges.push([start, end]);
      }
    }
  }
  if (ranges.length === 0) {
    return "";
  }
  const lines = [`--- a/${file}`, `+++ b/${file}`];
  for (const [start, end] of ranges) {
    const oldStart = oldOffsets[start] ?? 0;
    const newStart = newOffsets[start] ?? 0;
    const oldLen = (oldOffsets[end] ?? 0) - oldStart;
    const newLen = (newOffsets[end] ?? 0) - newStart;
    lines.push(`@@ -${span(oldStart, oldLen)} +${span(newStart, newLen)} @@`);
    for (const op of ops.slice(start, end)) {
      lines.push(`${op.kind}${op.line}`);
    }
  }
  return lines.join("\n");
};
