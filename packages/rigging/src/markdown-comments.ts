import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { DefaultTreeAdapterTypes } from "parse5";
import { parseFragment } from "parse5";

import type { Comment } from "./source-comments.ts";

/** Parse Markdown first so code examples are opaque, then parse its HTML. */
export const markdownComments = (content: string): Comment[] => {
  const comments: Comment[] = [];
  const htmlComments = (value: string, offset: number) => {
    const visit = (node: DefaultTreeAdapterTypes.Node) => {
      if (
        node.nodeName === "#comment" &&
        "data" in node &&
        node.sourceCodeLocation
      ) {
        comments.push({
          body: node.data,
          end: offset + node.sourceCodeLocation.endOffset,
          start: offset + node.sourceCodeLocation.startOffset,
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
    if (node.type === "html" && node.position?.start.offset !== undefined) {
      htmlComments(node.value, node.position.start.offset);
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
