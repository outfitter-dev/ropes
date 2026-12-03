import ts from "typescript-parser";

import { literalProperty, location, text } from "./javascript-ast.ts";
import type {
  DeclaredMessages,
  ExpectedMessageId,
} from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

/** Compare only literal message IDs in a recognized literal invalid group. */
export const expectedMessages = (
  file: SourceFile,
  options: ts.ObjectLiteralExpression,
  messages: DeclaredMessages
): ExpectedMessageId[] => {
  const invalid = literalProperty(options, "invalid");
  if (invalid === undefined || !ts.isArrayLiteralExpression(invalid)) {
    return [];
  }
  const result: ExpectedMessageId[] = [];
  for (const example of invalid.elements) {
    if (!ts.isObjectLiteralExpression(example)) {
      continue;
    }
    const errors = literalProperty(example, "errors");
    if (errors === undefined || !ts.isArrayLiteralExpression(errors)) {
      continue;
    }
    for (const error of errors.elements) {
      if (!ts.isObjectLiteralExpression(error)) {
        continue;
      }
      const node = literalProperty(error, "messageId");
      const id = text(node);
      if (id === undefined || node === undefined) {
        continue;
      }
      let status: ExpectedMessageId["status"] = "unknown";
      if (messages.status === "known") {
        status = messages.keys.some((key) => key.id === id)
          ? "declared"
          : "missing";
      }
      result.push({ id, location: location(file, node), status });
    }
  }
  return result;
};
