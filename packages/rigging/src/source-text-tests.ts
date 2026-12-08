import type { Finding, Inspection, SourceFile } from "./types.ts";

const TEST_FILE =
  /(?:^|\/)(?:__tests__\/.*|[^/]+\.(?:test|spec)\.[cm]?[jt]sx?)$/iu;
const IMPORT_LINE =
  /^\s*(?:import|export)\b.*?\bfrom\s+["'`][^"'`]+["'`]\s*;?\s*$/gmu;
const FILE_READ = /\b(?:Bun\.file|readFileSync|readFile)\s*\(/u;
const SOURCE_REF =
  /(?:["'`][^"'`]*(?:(?:^|\/)src\/|(?:^|\/)packages\/|\/[^"'`]+\.[cm]?[jt]sx?)[^"'`]*["'`]|\bSRC\b)/u;
const TEXT_ASSERTION =
  /\.(?:matchAll|toMatchSnapshot|toMatchInlineSnapshot|toContain|toMatch|includes|test)\s*\(/u;

/**
 * Tenet 1 (advisory-only): detects test files that read repository source files
 * and assert on their raw text or snapshot source, flagging candidates that may
 * belong in a lint rule instead of a test.
 */
export const inspectSourceTextTests = (
  files: readonly SourceFile[]
): Inspection => {
  const result: Inspection = { errors: [], findings: [], inspected: [] };
  for (const file of files) {
    if (!TEST_FILE.test(file.path)) {
      continue;
    }
    result.inspected.push(file.path);
    const body = file.content.replaceAll(IMPORT_LINE, "");
    const readMatch = FILE_READ.exec(file.content);
    if (
      readMatch === null ||
      !SOURCE_REF.test(body) ||
      !TEXT_ASSERTION.test(body)
    ) {
      continue;
    }
    const preceding = file.content.slice(0, readMatch.index).split("\n");
    const finding: Finding = {
      column: (preceding.at(-1)?.length ?? 0) + 1,
      line: preceding.length,
      message:
        "Test reads source files and asserts on raw text; consider moving source-text conventions to a lint rule or keeping an explicit rationale.",
      path: file.path,
      rule: "rigging/source-text-test",
    };
    result.findings.push(finding);
  }
  return result;
};
