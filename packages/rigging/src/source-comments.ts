import ts from "typescript-parser";

export interface Comment {
  start: number;
  end: number;
  body: string;
}

/** Traverse syntax boundaries so strings, regexes and template text stay opaque. */
export const sourceComments = (file: string, content: string): Comment[] => {
  const source = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true
  );
  const { diagnostics } = ts.transpileModule(content, {
    compilerOptions: {
      jsx: ts.JsxEmit.Preserve,
      target: ts.ScriptTarget.Latest,
    },
    fileName: file.replace(/\.d\.(?<extension>[cm]?ts)$/u, ".$<extension>"),
    reportDiagnostics: true,
  });
  if (
    diagnostics?.some(
      ({ category }) => category === ts.DiagnosticCategory.Error
    ) === true
  ) {
    throw new Error(
      "Cannot inspect comments because the source has invalid syntax."
    );
  }
  const jsxText: ts.TextRange[] = [];
  const recordJsxText = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      jsxText.push({ end: node.end, pos: node.pos });
    }
    ts.forEachChild(node, recordJsxText);
  };
  recordJsxText(source);
  const comments = new Map<number, Comment>();
  const collect = (range: ts.CommentRange) => {
    const marker = content.slice(range.pos, range.pos + 2);
    comments.set(range.pos, {
      body: content.slice(range.pos + 2, range.end - (marker === "/*" ? 2 : 0)),
      end: range.end,
      start: range.pos,
    });
  };
  const visit = (node: ts.Node) => {
    for (const range of ts.getLeadingCommentRanges(content, node.pos) ?? []) {
      collect(range);
    }
    for (const range of ts.getTrailingCommentRanges(content, node.end) ?? []) {
      collect(range);
    }
    for (const child of node.getChildren(source)) {
      visit(child);
    }
  };
  visit(source);
  return [...comments.values()]
    .filter(
      ({ start }) =>
        !jsxText.some(({ pos, end }) => start >= pos && start < end)
    )
    .toSorted((left, right) => left.start - right.start);
};

/** TypeScript recognizes line pragmas and only the final line of block pragmas. */
export const typescriptDirectiveBody = (comment: Comment, content: string) => {
  const raw = content.slice(comment.start, comment.end);
  const singleLine = raw.startsWith("//");
  const lastLine = (raw.split(/\r\n?|\n/u).at(-1) ?? "").trimStart();
  const expected = singleLine
    ? /^\/\/\/?\s*@ts-(?:ignore|expect-error)/u
    : /^(?:\/|\*)*\s*@ts-(?:ignore|expect-error)/u;
  if (expected.test(lastLine)) {
    return lastLine
      .slice(lastLine.indexOf("@ts-"))
      .replace(/\*\/$/u, "")
      .trim();
  }
  const leading = ts.getLeadingCommentRanges(content, 0) ?? [];
  if (
    singleLine &&
    leading.some(({ pos }) => pos === comment.start) &&
    /^\/\/\/?\s*@ts-nocheck(?=\s|:|$)/iu.test(raw)
  ) {
    return raw.slice(raw.toLowerCase().indexOf("@ts-nocheck")).trim();
  }
  return null;
};
