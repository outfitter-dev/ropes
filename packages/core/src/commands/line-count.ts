import path from "node:path";

import type { CeilingsRecord } from "../contracts/baseline.ts";
import { CEILINGS_VERSION } from "../contracts/baseline.ts";
import type { MaxLinesPolicy } from "../contracts/plan.ts";

interface ScanState {
  inBlockComment: boolean;
  inTemplate: boolean;
}

const REGEX_PRECEDER = new Set([
  "",
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "!",
  "?",
  "&",
  "|",
  "+",
  "-",
  "*",
  "%",
  "^",
  "~",
  "<",
  ">",
]);

const advanceLiteral = (
  ch: string,
  state: ScanState,
  quote: "'" | '"' | null
): { readonly nextQuote: "'" | '"' | null; readonly step: number } => {
  if (ch === "\\") {
    return { nextQuote: quote, step: 2 };
  }
  if (quote !== null && ch === quote) {
    return { nextQuote: null, step: 1 };
  }
  if (state.inTemplate && ch === "`") {
    state.inTemplate = false;
  }
  return { nextQuote: quote, step: 1 };
};

const skipRegexLiteral = (line: string, start: number): number | null => {
  let index = start + 1;
  let inClass = false;
  while (index < line.length) {
    const ch = line[index] ?? "";
    if (ch === "\\") {
      index += 2;
      continue;
    }
    if (ch === "[") {
      inClass = true;
    } else if (ch === "]") {
      inClass = false;
    } else if (ch === "/" && !inClass) {
      return index + 1;
    }
    index += 1;
  }
  return null;
};

const tryBlockOrRegex = (
  line: string,
  index: number,
  lastSignificant: string,
  state: ScanState
):
  | { readonly matched: "block"; readonly nextIndex: number }
  | { readonly matched: "comment-eol" }
  | { readonly matched: "regex"; readonly nextIndex: number }
  | null => {
  const ch = line[index] ?? "";
  const next = line[index + 1] ?? "";
  if (ch !== "/") {
    return null;
  }
  if (next === "/") {
    return { matched: "comment-eol" };
  }
  if (next === "*") {
    state.inBlockComment = true;
    return { matched: "block", nextIndex: index + 2 };
  }
  if (REGEX_PRECEDER.has(lastSignificant)) {
    const end = skipRegexLiteral(line, index);
    if (end !== null) {
      return { matched: "regex", nextIndex: end };
    }
  }
  return null;
};

const scanLineForCode = (line: string, state: ScanState): boolean => {
  let hasCode = false;
  let quote: "'" | '"' | null = null;
  let lastSignificant = "";
  let index = 0;
  while (index < line.length) {
    const ch = line[index] ?? "";
    if (state.inBlockComment) {
      const closed = ch === "*" && line[index + 1] === "/";
      if (closed) {
        state.inBlockComment = false;
      }
      index += closed ? 2 : 1;
      continue;
    }
    if (quote !== null || state.inTemplate) {
      hasCode = true;
      const moved = advanceLiteral(ch, state, quote);
      quote = moved.nextQuote;
      index += moved.step;
      continue;
    }
    if (ch === " " || ch === "\t") {
      index += 1;
      continue;
    }
    const slash = tryBlockOrRegex(line, index, lastSignificant, state);
    if (slash?.matched === "comment-eol") {
      break;
    }
    if (slash !== null) {
      if (slash.matched === "regex") {
        hasCode = true;
        lastSignificant = "/";
      }
      index = slash.nextIndex;
      continue;
    }
    hasCode = true;
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "`") {
      state.inTemplate = true;
    }
    lastSignificant = ch;
    index += 1;
  }
  return hasCode;
};

/**
 * Counts source lines matching `max-lines` semantics for
 * `skipBlankLines` and `skipComments`.
 */
export const countEffectiveLines = (
  source: string,
  options: { readonly skipBlankLines: boolean; readonly skipComments: boolean }
): number => {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  if (lines.length > 0 && lines.at(-1) === "") {
    lines.pop();
  }
  if (!options.skipBlankLines && !options.skipComments) {
    return lines.length;
  }
  const state: ScanState = { inBlockComment: false, inTemplate: false };
  let count = 0;
  for (const line of lines) {
    const blank = line.trim() === "";
    if (options.skipBlankLines && blank) {
      continue;
    }
    if (!options.skipComments) {
      count += 1;
      continue;
    }
    if (blank) {
      if (!state.inBlockComment) {
        count += 1;
      }
      continue;
    }
    if (scanLineForCode(line, state)) {
      count += 1;
    }
  }
  return count;
};

export interface SettledCeilings {
  readonly ceilings: CeilingsRecord | undefined;
  readonly dropped: readonly string[];
  readonly lowered: number;
}

/**
 * Lowers numeric `max-lines` ceilings after a complete whole-scope observation.
 * Never raises a ceiling; preserves sparse-checkout files listed in `held` and
 * present files outside `eligible` (e.g., excluded or with syntax errors).
 */
export const settleMaxLinesCeilings = async (
  root: string,
  current: CeilingsRecord | undefined,
  policy: MaxLinesPolicy | undefined,
  held: ReadonlySet<string>,
  eligible?: ReadonlySet<string>
): Promise<SettledCeilings> => {
  const recorded = current?.["max-lines"];
  if (recorded === undefined || policy === undefined) {
    return { ceilings: current, dropped: [], lowered: 0 };
  }
  const nextEntries: Record<string, number> = {};
  const dropped: string[] = [];
  let lowered = 0;
  const pairs = Object.entries(recorded).toSorted(([a], [b]) =>
    a.localeCompare(b)
  );
  const observations = await Promise.all(
    pairs.map(async ([file, limit]) => {
      if (held.has(file)) {
        return { file, kind: "held" as const, limit };
      }
      const handle = Bun.file(path.join(root, file));
      if (!(await handle.exists())) {
        return { file, kind: "gone" as const, limit };
      }
      if (eligible !== undefined && !eligible.has(file)) {
        return { file, kind: "held" as const, limit };
      }
      const text = await handle.text();
      return {
        file,
        kind: "present" as const,
        limit,
        observed: countEffectiveLines(text, policy),
      };
    })
  );
  for (const obs of observations) {
    if (obs.kind === "held") {
      nextEntries[obs.file] = obs.limit;
      continue;
    }
    if (obs.kind === "gone") {
      dropped.push(obs.file);
      continue;
    }
    if (obs.observed <= policy.max) {
      lowered += 1;
      continue;
    }
    if (obs.observed < obs.limit) {
      nextEntries[obs.file] = obs.observed;
      lowered += 1;
      continue;
    }
    nextEntries[obs.file] = obs.limit;
  }
  const hasRemaining = Object.keys(nextEntries).length > 0;
  return {
    ceilings: hasRemaining
      ? { "max-lines": nextEntries, version: CEILINGS_VERSION }
      : undefined,
    dropped,
    lowered,
  };
};
