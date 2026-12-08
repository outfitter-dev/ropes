import path from "node:path";

import type { FileOutcome } from "../adapter.ts";

/**
 * A root config that must import a file Ropes keeps, by that file's full
 * name. Both paths are root-relative.
 */
export interface KeptImport {
  readonly from: string;
  readonly to: string;
}

/** An import path ends in `.ts` and the compiler options do not allow it. */
const EXTENSION_RULE = "TS5097";

/** The quoted import path that starts where the compiler points. */
const QUOTED = /^(?<quote>["'])(?<specifier>[^"']+)\k<quote>/u;

/** Every line break the compiler counts, so its line numbers hold here. */
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/u;

const namesKept = (
  line: string | undefined,
  column: number,
  kept: KeptImport
): boolean => {
  const at = (line ?? "").slice(column - 1);
  const specifier = QUOTED.exec(at)?.groups?.specifier;
  return (
    specifier !== undefined &&
    specifier.startsWith(".") &&
    path.posix.join(path.posix.dirname(kept.from), specifier) === kept.to
  );
};

const settle = async (
  root: string,
  outcome: FileOutcome,
  kept: readonly KeptImport[]
): Promise<FileOutcome> => {
  const file = Bun.file(path.join(root, outcome.path));
  const text = (await file.exists()) ? await file.text() : "";
  const lines = text.split(LINE_BREAK);
  const findings = outcome.findings.filter(
    (finding) =>
      finding.rule !== EXTENSION_RULE ||
      !kept.some((entry) =>
        namesKept(
          lines[finding.range.start.line - 1],
          finding.range.start.column,
          entry
        )
      )
  );
  return {
    ...outcome,
    findings,
    status: findings.length > 0 ? "findings" : "passed",
  };
};

/**
 * Drops the one error Ropes causes by its own rule. The tool that reads a
 * root config loads it as a module and needs the full file name in the
 * import, so the import of the kept file cannot be written another way. A
 * repository whose compiler options do not allow that spelling would
 * otherwise fail on the line Ropes told it to write. Every other error in
 * the file stays, and so does this error on any other import.
 */
export const withoutKeptImports = (
  root: string,
  outcomes: readonly FileOutcome[],
  kept: readonly KeptImport[]
): Promise<FileOutcome[]> =>
  Promise.all(
    outcomes.map(async (outcome) => {
      const matches = kept.filter((entry) => entry.from === outcome.path);
      return matches.length === 0 || outcome.status !== "findings"
        ? outcome
        : await settle(root, outcome, matches);
    })
  );
