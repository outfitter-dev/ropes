import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { DefaultTreeAdapterTypes } from "parse5";
import { parseFragment } from "parse5";

import type { Comment } from "./source-comments.ts";

/** CommonMark removes quote/list prefixes from HTML values on every line. */
const sourceOffsets = (value: string, raw: string, base: number) => {
  const valueLines = value.split(/\r\n?|\n/u);
  const rawLines = raw.split(/\r\n?|\n/u);
  const valueStarts = [
    0,
    ...[...value.matchAll(/\r\n?|\n/gu)].map(
      (match) => match.index + match[0].length
    ),
  ];
  const rawStarts = [
    0,
    ...[...raw.matchAll(/\r\n?|\n/gu)].map(
      (match) => match.index + match[0].length
    ),
  ];
  return (offset: number) => {
    const line = valueStarts.findLastIndex((start) => start <= offset);
    const valueLine = valueLines[line];
    const rawLine = rawLines[line];
    const valueStart = valueStarts[line];
    const rawStart = rawStarts[line];
    if (
      valueLine === undefined ||
      rawLine === undefined ||
      valueStart === undefined ||
      rawStart === undefined ||
      !rawLine.endsWith(valueLine)
    ) {
      throw new Error("Cannot map a Markdown HTML comment to its source.");
    }
    return (
      base + rawStart + rawLine.length - valueLine.length + offset - valueStart
    );
  };
};

/** Parse Markdown first so code examples are opaque, then parse its HTML. */
export const markdownComments = (content: string): Comment[] => {
  const comments: Comment[] = [];
  const htmlComments = (value: string, raw: string, base: number) => {
    const sourceOffset = sourceOffsets(value, raw, base);
    const visit = (node: DefaultTreeAdapterTypes.Node) => {
      if (
        node.nodeName === "#comment" &&
        "data" in node &&
        node.sourceCodeLocation
      ) {
        comments.push({
          body: node.data,
          end: sourceOffset(node.sourceCodeLocation.endOffset),
          start: sourceOffset(node.sourceCodeLocation.startOffset),
        });
      }
      if ("childNodes" in node) {
        for (const child of node.childNodes) {
          visit(child);
        }
      }
    };
    visit(parseFragment(value, { sourceCodeLocationInfo: true }));
  };
  const visit = (node: Nodes) => {
    if (
      node.type === "html" &&
      node.position?.start.offset !== undefined &&
      node.position.end.offset !== undefined
    ) {
      htmlComments(
        node.value,
        content.slice(node.position.start.offset, node.position.end.offset),
        node.position.start.offset
      );
    }
    if ("children" in node) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };
  visit(fromMarkdown(content));
  return comments;
};
