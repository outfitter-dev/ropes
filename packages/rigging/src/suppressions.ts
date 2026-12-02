import { markdownComments } from "./markdown-comments.ts";
import type { Comment } from "./source-comments.ts";
import { sourceComments, typescriptDirectiveBody } from "./source-comments.ts";
import type { Finding, Inspection, SourceFile } from "./types.ts";

const nativeDirective =
  /^(?:(?:oxlint|eslint)-disable(?:-next-line|-line)?(?=\s|$)|@ts-(?:ignore|expect-error|nocheck)(?=\s|:|$))/u;
const markdownDirective =
  /^(?:(?:rumdl|markdownlint)-(?:disable(?:-file|-next-line|-line)?|configure-file)|prettier-ignore)(?=\s|$)/u;
const bodyOf = (comment: Comment) =>
  comment.body.replaceAll(/^\s*\*\s?/gmu, "").trim();

const previousReason = (
  comments: Comment[],
  index: number,
  content: string,
  directive: RegExp
) => {
  const previous = comments[index - 1];
  const current = comments[index];
  if (!previous || !current) {
    return false;
  }
  const gap = content.slice(previous.end, current.start);
  const body = bodyOf(previous);
  return (
    /^\s*$/u.test(gap) &&
    gap.split("\n").length <= 2 &&
    /[\p{L}\p{N}]/u.test(body) &&
    !directive.test(body) &&
    typescriptDirectiveBody(previous, content) === null &&
    !/^(?:(?:oxlint|eslint|rumdl|markdownlint)-(?:enable|capture|restore)(?=\s|$)|@ts-check(?=\s|:|$))/u.test(
      body
    )
  );
};

const inlineReason = (body: string, directive: string) => {
  const rest = body.slice(directive.length);
  if (directive.startsWith("@ts-")) {
    return /[\p{L}\p{N}]/u.test(rest.replace(/^\s*[:-]+\s*/u, ""));
  }
  return /\s--\s*[^\s]/u.test(rest);
};

const markdownApplies = (
  file: SourceFile,
  comment: Comment,
  body: string,
  directive: string
) => {
  if (directive.endsWith("configure-file")) {
    const settings: unknown = JSON.parse(body.slice(directive.length).trim());
    if (
      settings === null ||
      typeof settings !== "object" ||
      !Object.values(settings).some((value) => value === false)
    ) {
      return false;
    }
  }
  if (directive.endsWith("disable-line")) {
    return true;
  }
  const lineStart = file.content.lastIndexOf("\n", comment.start - 1) + 1;
  const nextLine = file.content.indexOf("\n", comment.end);
  const lineEnd = nextLine === -1 ? file.content.length : nextLine;
  return (
    file.content.slice(lineStart, comment.start).trim() === "" &&
    file.content.slice(comment.end, lineEnd).trim() === ""
  );
};

const inspectFile = (file: SourceFile): Finding[] => {
  const markdown = /\.(?:md|markdown)$/iu.test(file.path);
  const comments = markdown
    ? markdownComments(file.content)
    : sourceComments(file.path, file.content);
  const directive = markdown ? markdownDirective : nativeDirective;
  const findings: Finding[] = [];
  for (const [index, comment] of comments.entries()) {
    const typescript = markdown
      ? null
      : typescriptDirectiveBody(comment, file.content);
    const body = typescript ?? bodyOf(comment);
    const match = directive.exec(body);
    if (!match || (match[0].startsWith("@ts-") && typescript === null)) {
      continue;
    }
    if (markdown && !markdownApplies(file, comment, body, match[0])) {
      continue;
    }
    if (
      inlineReason(body, match[0]) ||
      previousReason(comments, index, file.content, directive)
    ) {
      continue;
    }
    const directiveOffset =
      comment.start +
      file.content.slice(comment.start, comment.end).indexOf(match[0]);
    const preceding = file.content.slice(0, directiveOffset).split("\n");
    findings.push({
      column: (preceding.at(-1)?.length ?? 0) + 1,
      line: preceding.length,
      message: `Explain why ${match[0]} is needed in its comment or the immediately preceding comment.`,
      path: file.path,
      rule: "rigging/suppression-reason",
    });
  }
  return findings;
};

export const inspectSuppressions = (files: SourceFile[]): Inspection => {
  const result: Inspection = { errors: [], findings: [], inspected: [] };
  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?|md|markdown)$/iu.test(file.path)) {
      continue;
    }
    try {
      result.findings.push(...inspectFile(file));
      result.inspected.push(file.path);
    } catch (error) {
      result.errors.push({
        message:
          error instanceof Error
            ? error.message
            : "Cannot inspect suppression comments.",
        path: file.path,
      });
    }
  }
  return result;
};
