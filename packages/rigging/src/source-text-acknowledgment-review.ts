import { createHash } from "node:crypto";

import ts from "typescript-parser";

import type { ConsumerMatcher } from "./audit-source-text-syntax.ts";
import { matcherKind } from "./audit-source-text-syntax.ts";
import type { AuditLocation } from "./audit-source-text.ts";
import { parseSource } from "./javascript-ast.ts";
import type { SourceFile } from "./types.ts";

export interface SourceTextAcknowledgment {
  readonly path: string;
  readonly rationale: string;
  readonly rule: string;
}

export type SourceTextAcknowledgmentUnknown =
  | "current-source-malformed"
  | "current-source-missing"
  | "path-mismatch"
  | "reviewed-source-malformed"
  | "reviewed-source-missing"
  | "rule-unsupported";

export type SourceTextAssertionCategory = ConsumerMatcher | "other-expect";

export interface SourceTextAssertionDelta {
  readonly location: AuditLocation;
  readonly matcher: SourceTextAssertionCategory;
}

export interface SourceTextAcknowledgmentReview {
  readonly acknowledgment: SourceTextAcknowledgment;
  readonly added: readonly SourceTextAssertionDelta[];
  readonly removed: readonly SourceTextAssertionDelta[];
  readonly status: "changed" | "unchanged" | "unknown";
  readonly unknown: SourceTextAcknowledgmentUnknown | null;
}

interface AssertionRecord extends SourceTextAssertionDelta {
  readonly fingerprint: string;
}

const leafValue = (node: ts.Node, source: ts.SourceFile): string => {
  if (ts.isStringLiteral(node)) {
    return node.text;
  }
  return ts.isJsxText(node) ? node.getFullText(source) : node.getText(source);
};

const fingerprint = (
  source: ts.SourceFile,
  call: ts.CallExpression
): string => {
  const hash = createHash("sha256");
  const field = (value: string): void => {
    hash.update(`${Buffer.byteLength(value)}:`);
    hash.update(value);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) {
      return;
    }
    field("enter");
    field(String(node.kind));
    const children = node.getChildren(source);
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
    } else {
      field(leafValue(node, source));
    }
    field("exit");
    field(String(node.kind));
  };
  visit(call);
  return hash.digest("hex");
};

const location = (
  source: ts.SourceFile,
  file: SourceFile,
  call: ts.CallExpression
): AuditLocation => {
  const point = source.getLineAndCharacterOfPosition(call.getStart(source));
  return { column: point.character + 1, line: point.line + 1, path: file.path };
};

const rootedInExpectCall = (node: ts.Expression): boolean => {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "expect"
  ) {
    return true;
  }
  return ts.isPropertyAccessExpression(node)
    ? rootedInExpectCall(node.expression)
    : false;
};

const assertionCategory = (
  call: ts.CallExpression
): SourceTextAssertionCategory | undefined => {
  if (
    !ts.isPropertyAccessExpression(call.expression) ||
    !rootedInExpectCall(call.expression.expression)
  ) {
    return undefined;
  }
  return matcherKind(call) ?? "other-expect";
};

const assertions = (file: SourceFile): readonly AssertionRecord[] => {
  const source = parseSource(file);
  const found: AssertionRecord[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const matcher = assertionCategory(node);
      if (matcher !== undefined) {
        found.push({
          fingerprint: fingerprint(source, node),
          location: location(source, file, node),
          matcher,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const malformed = (file: SourceFile): boolean =>
  ts
    .transpileModule(file.content, {
      compilerOptions: {
        jsx: ts.JsxEmit.Preserve,
        target: ts.ScriptTarget.Latest,
      },
      fileName: file.path,
      reportDiagnostics: true,
    })
    .diagnostics?.some(
      ({ category }) => category === ts.DiagnosticCategory.Error
    ) ?? false;

const unknownReview = (
  acknowledgment: SourceTextAcknowledgment,
  unknown: SourceTextAcknowledgmentUnknown
): SourceTextAcknowledgmentReview => ({
  acknowledgment,
  added: [],
  removed: [],
  status: "unknown",
  unknown,
});

const inputUnknown = (
  reviewed: SourceFile | undefined,
  current: SourceFile | undefined,
  acknowledgment: SourceTextAcknowledgment
): SourceTextAcknowledgmentUnknown | undefined => {
  if (reviewed === undefined) {
    return "reviewed-source-missing";
  }
  if (current === undefined) {
    return "current-source-missing";
  }
  if (acknowledgment.rule !== "source-text-test") {
    return "rule-unsupported";
  }
  if (
    reviewed.path !== acknowledgment.path ||
    current.path !== acknowledgment.path
  ) {
    return "path-mismatch";
  }
  if (malformed(reviewed)) {
    return "reviewed-source-malformed";
  }
  return malformed(current) ? "current-source-malformed" : undefined;
};

const publicDelta = ({ location: itemLocation, matcher }: AssertionRecord) => ({
  location: itemLocation,
  matcher,
});

/** Compare reviewed and current supported assertion syntax without reading files. */
export const reviewSourceTextAcknowledgment = (
  reviewed: SourceFile | undefined,
  current: SourceFile | undefined,
  acknowledgment: SourceTextAcknowledgment
): SourceTextAcknowledgmentReview => {
  const unknown = inputUnknown(reviewed, current, acknowledgment);
  if (
    unknown !== undefined ||
    reviewed === undefined ||
    current === undefined
  ) {
    return unknownReview(acknowledgment, unknown ?? "reviewed-source-missing");
  }
  const reviewedAssertions = assertions(reviewed);
  const unmatched = [...assertions(current)];
  const removed = reviewedAssertions.filter((item) => {
    const match = unmatched.findIndex(
      ({ fingerprint: candidate }) => candidate === item.fingerprint
    );
    if (match === -1) {
      return true;
    }
    unmatched.splice(match, 1);
    return false;
  });
  return {
    acknowledgment,
    added: unmatched.map(publicDelta),
    removed: removed.map(publicDelta),
    status:
      unmatched.length === 0 && removed.length === 0 ? "unchanged" : "changed",
    unknown: null,
  };
};
