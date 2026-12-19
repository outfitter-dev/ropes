import {
  callAt,
  consumerCalls,
  functionScopes,
  readKind,
  sameScope,
  smallestScope,
  testScopes,
} from "./audit-source-text-syntax.ts";
import type { ConsumerMatcher, ReadKind } from "./audit-source-text-syntax.ts";
import { parseSource } from "./javascript-ast.ts";
import type { Finding, SourceFile } from "./types.ts";

export interface AuditLocation {
  readonly column: number;
  readonly line: number;
  readonly path: string;
}

export interface AuditConsumer {
  readonly kind: "evidence" | "inferred";
  readonly location: AuditLocation;
  readonly matcher: ConsumerMatcher;
}

export type AuditUnknown =
  | "no-direct-consumer"
  | "no-supported-consumer"
  | "read-call-unmatched"
  | "read-kind-unknown"
  | "read-outside-test"
  | "source-unavailable";

export interface SourceTextAuditItem {
  readonly consumers: readonly AuditConsumer[];
  readonly read: AuditLocation & { readonly kind: ReadKind | "unknown" };
  readonly unknown: AuditUnknown | null;
}

export interface AuditBriefReview {
  readonly sourceTextTests: readonly SourceTextAuditItem[];
}

const locationOf = (
  source: ReturnType<typeof parseSource>,
  file: SourceFile,
  position: number
): AuditLocation => {
  const point = source.getLineAndCharacterOfPosition(position);
  return { column: point.character + 1, line: point.line + 1, path: file.path };
};

const unavailable = (
  finding: Finding,
  unknown: AuditUnknown
): SourceTextAuditItem => ({
  consumers: [],
  read: {
    column: finding.column,
    kind: "unknown",
    line: finding.line,
    path: finding.path,
  },
  unknown,
});

const consumerUnknown = (
  consumers: readonly AuditConsumer[]
): AuditUnknown | null => {
  if (consumers.some(({ kind }) => kind === "evidence")) {
    return null;
  }
  return consumers.length === 0
    ? "no-supported-consumer"
    : "no-direct-consumer";
};

const inspectFinding = (
  finding: Finding,
  file: SourceFile | undefined
): SourceTextAuditItem => {
  if (file === undefined) {
    return unavailable(finding, "source-unavailable");
  }
  const source = parseSource(file);
  const read = callAt(source, finding.line, finding.column);
  if (read === undefined) {
    return unavailable(finding, "read-call-unmatched");
  }
  const kind = readKind(source, read);
  if (kind === undefined) {
    return unavailable(finding, "read-kind-unknown");
  }
  const tests = testScopes(source);
  const functions = functionScopes(source);
  const readTest = smallestScope(tests, read.getStart(source));
  const readFunction = smallestScope(functions, read.getStart(source));
  if (readTest === undefined || readFunction === undefined) {
    return {
      consumers: [],
      read: { ...locationOf(source, file, read.getStart(source)), kind },
      unknown: "read-outside-test",
    };
  }
  const consumers = consumerCalls(source).flatMap(
    ({ call, inferred, matcher }): AuditConsumer[] => {
      const consumerTest = smallestScope(tests, call.getStart(source));
      const consumerFunction = smallestScope(functions, call.getStart(source));
      if (
        consumerTest === undefined ||
        consumerFunction === undefined ||
        !sameScope(readTest, consumerTest) ||
        !sameScope(readFunction, consumerFunction)
      ) {
        return [];
      }
      const evidence =
        call.getStart(source) <= read.getStart(source) && read.end <= call.end;
      if (!evidence && (!inferred || call.getStart(source) <= read.end)) {
        return [];
      }
      return [
        {
          kind: evidence ? "evidence" : "inferred",
          location: locationOf(source, file, call.getStart(source)),
          matcher,
        },
      ];
    }
  );
  const ordered = consumers.toSorted(
    (a, b) =>
      a.location.line - b.location.line || a.location.column - b.location.column
  );
  return {
    consumers: ordered,
    read: { ...locationOf(source, file, read.getStart(source)), kind },
    unknown: consumerUnknown(ordered),
  };
};

/** Adds bounded syntax evidence to the human brief without changing JSON. */
export const buildAuditBriefReview = (
  findings: readonly Finding[],
  files: readonly SourceFile[]
): AuditBriefReview => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return {
    sourceTextTests: findings
      .filter((finding) => finding.rule === "rigging/source-text-test")
      .map((finding) => inspectFinding(finding, byPath.get(finding.path)))
      .toSorted(
        (a, b) =>
          a.read.path.localeCompare(b.read.path) ||
          a.read.line - b.read.line ||
          a.read.column - b.read.column
      ),
  };
};
