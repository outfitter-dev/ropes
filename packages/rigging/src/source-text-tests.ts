import type { Finding, Inspection, SourceFile } from "./types.ts";

const TEST_FILE =
  /(?:^|\/)(?:__tests__\/.*|[^/]+\.(?:test|spec)\.[cm]?[jt]sx?)$/iu;
const IMPORT_LINE =
  /^\s*(?:import|export)\b.*?\bfrom\s+["'`][^"'`]+["'`]\s*;?\s*$/gmu;
const FILE_READ = /\b(?:Bun\.file|readFileSync|readFile)\s*\(/gu;
const REPO_ANCHOR =
  /\b(?:import\.meta\.(?:url|dir|dirname)|__dirname|REPO_ROOT|SRC)\b|\bnew\s+URL\s*\(\s*["'`]\.\.?\//u;
const DIRECT_SOURCE_ARG =
  /^\s*(?:["'`](?:\.\.?\/)*(?:src|packages|apps)\/[^"'`]+["'`]|`[^`]*\$\{\s*(?:SRC|REPO_ROOT|PACKAGES|__dirname)\s*\}[^`]*`|(?:(?:path\.)?(?:join|resolve)\s*\(\s*(?:SRC|REPO_ROOT|__dirname|import\.meta\.(?:dir|dirname)|process\.cwd\(\))|new\s+URL\s*\([^)]*import\.meta\.url))/u;
const CONST_SOURCE_DECL =
  /\b(?:const|let|var)\s+(?<name>[A-Za-z_$][\w$]*)\s*=\s*(?<rhs>[^\n;]+)/gu;
const SIMPLE_IDENT = /^\s*(?<ident>[A-Za-z_$][\w$]*)\s*$/u;
const BUN_FILE_EXISTS_ONLY = /^\s*\.\s*exists\s*\(/u;
const SCRATCH_TEST =
  /\b(?:mkdtemp|mkdtempSync|tmpdir|createScratch|makeTempDir|Bun\.write|writeFile|writeFileSync)\s*\(/u;
const SOURCE_REF =
  /(?:["'`][^"'`]*(?:(?:^|\/)src\/|(?:^|\/)packages\/|(?:^|\/)apps\/|\/[^"'`]+\.[cm]?[jt]sx?)[^"'`]*["'`]|\bSRC\b)/u;
const TEXT_ASSERTION =
  /\.(?:matchAll|toMatchSnapshot|toMatchInlineSnapshot|toContain|toMatch|includes|test)\s*\(/u;

const argumentSlice = (content: string, openParenEnd: number): string => {
  let depth = 1;
  let index = openParenEnd;
  while (index < content.length && depth > 0) {
    const ch = content[index];
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    }
    index += 1;
  }
  return content.slice(openParenEnd, Math.max(openParenEnd, index - 1));
};

const firstArgument = (args: string): string => {
  let depth = 0;
  let quote: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const ch = args[index];
    if (quote !== null) {
      if (ch === "\\") {
        index += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      return args.slice(0, index);
    }
  }
  return args;
};

const isInsideQuotes = (content: string, index: number): boolean => {
  const lineStart = content.lastIndexOf("\n", index - 1) + 1;
  let quote: string | null = null;
  for (let i = lineStart; i < index; i += 1) {
    const ch = content[i];
    if (quote !== null) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
    }
  }
  return quote !== null;
};

const collectSourceConstNames = (body: string): ReadonlySet<string> => {
  const names = new Set<string>();
  for (const match of body.matchAll(CONST_SOURCE_DECL)) {
    const name = match.groups?.name;
    const rhs = match.groups?.rhs;
    if (
      name !== undefined &&
      rhs !== undefined &&
      DIRECT_SOURCE_ARG.test(rhs)
    ) {
      names.add(name);
    }
  }
  return names;
};

const findRepoSourceRead = (
  content: string,
  body: string
): RegExpExecArray | null => {
  const hasScratch = SCRATCH_TEST.test(content);
  const hasRepoAnchor = REPO_ANCHOR.test(body);
  const sourceConsts = collectSourceConstNames(body);
  for (const match of content.matchAll(FILE_READ)) {
    if (isInsideQuotes(content, match.index)) {
      continue;
    }
    const openEnd = match.index + match[0].length;
    const arg = argumentSlice(content, openEnd);
    const closeEnd = openEnd + arg.length + 1;
    if (
      match[0].startsWith("Bun.file") &&
      BUN_FILE_EXISTS_ONLY.test(content.slice(closeEnd))
    ) {
      continue;
    }
    const firstArg = firstArgument(arg);
    if (DIRECT_SOURCE_ARG.test(firstArg)) {
      return match;
    }
    const ident = SIMPLE_IDENT.exec(firstArg)?.groups?.ident;
    if (ident !== undefined && sourceConsts.has(ident)) {
      return match;
    }
    if (!hasScratch && SOURCE_REF.test(firstArg)) {
      return match;
    }
    if (!hasScratch && hasRepoAnchor && SOURCE_REF.test(body)) {
      return match;
    }
  }
  return null;
};

/**
 * Tenet 1 (advisory by default): detects test files that read repository source
 * files and assert on their raw text or snapshot source, flagging candidates
 * that may belong in a lint rule instead of a test while ignoring scratch
 * temp-directory fixture reads.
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
    if (!TEXT_ASSERTION.test(body)) {
      continue;
    }
    const readMatch = findRepoSourceRead(file.content, body);
    if (readMatch === null) {
      continue;
    }
    const preceding = file.content.slice(0, readMatch.index).split("\n");
    const finding: Finding = {
      column: (preceding.at(-1)?.length ?? 0) + 1,
      line: preceding.length,
      message:
        "Test reads source files and asserts on raw text; consider moving source-text conventions to a lint rule or recording a reviewed acknowledgment.",
      path: file.path,
      rule: "rigging/source-text-test",
    };
    result.findings.push(finding);
  }
  return result;
};
