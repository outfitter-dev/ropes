import { markdownComments } from "./markdown-comments.ts";
import type { Comment } from "./source-comments.ts";
import { sourceComments, typescriptDirectiveBody } from "./source-comments.ts";
import { isNonReasonDirective, markdownApplies } from "./suppressions.ts";
import type { Finding, Inspection, SourceFile } from "./types.ts";

const NATIVE_DIRECTIVE =
  /^(?:(?:oxlint|eslint)-disable(?:-next-line|-line)?(?=\s|$)|@ts-(?:ignore|expect-error|nocheck)(?=\s|:|$))/u;
const MARKDOWN_DIRECTIVE =
  /^(?:(?:rumdl|markdownlint)-(?:disable(?:-file|-next-line|-line)?|configure-file)|prettier-ignore)(?=\s|$)/u;

const bodyOf = (comment: Comment): string =>
  comment.body.replaceAll(/^\s*\*\s?/gmu, "").trim();

const normalizeReason = (raw: string): string =>
  raw
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();

const extractInlineReason = (
  body: string,
  directive: string
): { readonly reason: string; readonly target: string } | null => {
  const rest = body.slice(directive.length);
  if (directive.startsWith("@ts-")) {
    const cleaned = rest.replace(/^\s*[:-]+\s*/u, "").trim();
    return /[\p{L}\p{N}]/u.test(cleaned)
      ? { reason: cleaned, target: directive }
      : null;
  }
  const sep = /\s--\s*/u.exec(rest);
  if (sep === null) {
    return null;
  }
  const target = rest.slice(0, sep.index).trim() || directive;
  const reason = rest.slice(sep.index + sep[0].length).trim();
  return /[\p{L}\p{N}]/u.test(reason) ? { reason, target } : null;
};

const extractPreviousReason = (
  comments: readonly Comment[],
  index: number,
  content: string,
  directive: RegExp,
  markdown: boolean
): string | null => {
  const previous = comments[index - 1];
  const current = comments[index];
  if (previous === undefined || current === undefined) {
    return null;
  }
  const rawGap = content.slice(previous.end, current.start);
  const gap = markdown
    ? rawGap.replaceAll(/(?<newline>^|\n)[\t ]*(?:>[\t ]*)+/gu, "$<newline>")
    : rawGap;
  const body = bodyOf(previous);
  const adjacent =
    /^\s*$/u.test(gap) &&
    gap.split("\n").length <= 2 &&
    /[\p{L}\p{N}]/u.test(body) &&
    !directive.test(body) &&
    typescriptDirectiveBody(previous, content) === null &&
    !isNonReasonDirective(body);
  return adjacent ? body : null;
};

interface ExplainedSuppression {
  readonly column: number;
  readonly line: number;
  readonly normalizedReason: string;
  readonly path: string;
  readonly rawReason: string;
  readonly ruleKey: string;
}

const resolveDirectiveMatch = (
  comment: Comment,
  content: string,
  directive: RegExp,
  markdown: boolean
): { readonly body: string; readonly matched: string } | null => {
  const tsBody = markdown ? null : typescriptDirectiveBody(comment, content);
  const body = tsBody ?? bodyOf(comment);
  const match = directive.exec(body);
  if (match === null || (match[0].startsWith("@ts-") && tsBody === null)) {
    return null;
  }
  if (markdown) {
    try {
      if (!markdownApplies(body, match[0])) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return { body, matched: match[0] };
};

const collectFromFile = (file: SourceFile): ExplainedSuppression[] => {
  const markdown = /\.(?:md|markdown)$/iu.test(file.path);
  const comments = markdown
    ? markdownComments(file.content)
    : sourceComments(file.path, file.content);
  const directive = markdown ? MARKDOWN_DIRECTIVE : NATIVE_DIRECTIVE;
  const out: ExplainedSuppression[] = [];
  for (const [index, comment] of comments.entries()) {
    const resolved = resolveDirectiveMatch(
      comment,
      file.content,
      directive,
      markdown
    );
    if (resolved === null) {
      continue;
    }
    const { body, matched } = resolved;
    const inline = extractInlineReason(body, matched);
    const prev =
      inline === null
        ? extractPreviousReason(
            comments,
            index,
            file.content,
            directive,
            markdown
          )
        : null;
    const rawReason = inline?.reason ?? prev;
    if (rawReason === null) {
      continue;
    }
    const normalized = normalizeReason(rawReason);
    if (normalized === "") {
      continue;
    }
    const ruleKey =
      inline?.target ?? (body.slice(matched.length).trim() || matched);
    const offset =
      comment.start +
      file.content.slice(comment.start, comment.end).indexOf(matched);
    const preceding = file.content.slice(0, offset).split("\n");
    out.push({
      column: (preceding.at(-1)?.length ?? 0) + 1,
      line: preceding.length,
      normalizedReason: normalized,
      path: file.path,
      rawReason,
      ruleKey,
    });
  }
  return out;
};

/**
 * Tenet 4 (advisory-only): clusters explained suppressions by `(rule, normalizedReason)`
 * and flags recurring reasons reaching `threshold` (default 3) as evidence that
 * the rule, its scope, or the API should change.
 */
export const inspectSuppressionClusters = (
  files: readonly SourceFile[],
  threshold = 3
): Inspection => {
  const result: Inspection = { errors: [], findings: [], inspected: [] };
  const groups = new Map<string, ExplainedSuppression[]>();
  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?|md|markdown)$/iu.test(file.path)) {
      continue;
    }
    result.inspected.push(file.path);
    try {
      for (const item of collectFromFile(file)) {
        const key = `${item.ruleKey}\0${item.normalizedReason}`;
        const bucket = groups.get(key) ?? [];
        bucket.push(item);
        groups.set(key, bucket);
      }
    } catch {
      // Syntax errors are already reported by inspectSuppressions.
    }
  }
  for (const items of groups.values()) {
    if (items.length < threshold) {
      continue;
    }
    for (const item of items) {
      const finding: Finding = {
        column: item.column,
        line: item.line,
        message: `Suppression reason "${item.rawReason}" recurs ${items.length} times for ${item.ruleKey}; revisit the rule, its scope, or the API instead of repeating suppressions.`,
        path: item.path,
        rule: "rigging/recurring-suppression-reason",
      };
      result.findings.push(finding);
    }
  }
  return result;
};
