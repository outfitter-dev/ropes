import type { CompareReport } from "../contracts/compare.ts";

/**
 * What a run that was allowed to run the repository's code says about it:
 * the names it was given, and each file whose code ran for them. A run that
 * was allowed nothing says nothing.
 */
export const allowedLines = (report: CompareReport): string[] => {
  const { allowedCode } = report;
  if (allowedCode === undefined) {
    return [];
  }
  const ran = [...report.findings, ...report.rules].flatMap(
    ({ ranCode, replaces }) =>
      (ranCode ?? []).map(
        ({ file, kind }) => `    ${file}  (${kind}, for ${replaces})`
      )
  );
  const head = `This run was allowed to run code from the repository (--allow-code=${allowedCode.join(",")})`;
  const lines = [...new Set(ran)].toSorted();
  return lines.length === 0
    ? [`${head}. Nothing in it needed that.`]
    : [`${head}. It ran:`, ...lines];
};
