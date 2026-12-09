import { EXIT_CODE } from "@ropes/core";
import { renderOperationFailureJson } from "@ropes/core/render";

import { checkJqFilter, filterJson } from "./jq.ts";

// A file name can hold characters that move the cursor, recolour the screen or
// reorder text. Each is written as a `\uXXXX` escape, which reads the same to a
// person and stays valid inside JSON text. Line breaks and tabs are layout, and
// so is a carriage return that ends a line, which a patch for a CRLF file holds.
// One on its own returns the cursor to the line's start and is escaped.
const UNSAFE = /[^\P{Cc}\n\t\r]|\r(?!\n)|\p{Cf}/gu;

/** One UTF-16 unit as JSON writes it. */
const escaped = (unit: string): string =>
  `\\u${(unit.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`;

export const printable = (text: string): string =>
  text.replaceAll(UNSAFE, (character) =>
    // Split by unit: a character past the basic plane is a pair of escapes.
    character.split("").map(escaped).join("")
  );

let capturedOutput: string[] | null = null;

export const print = (output: string): void => {
  if (capturedOutput !== null) {
    capturedOutput.push(output);
    return;
  }
  process.stdout.write(`${printable(output)}\n`);
};

export const fail = (message: string, json: boolean): number => {
  const text = json ? renderOperationFailureJson(message) : `rope: ${message}`;
  process.stderr.write(`${printable(text)}\n`);
  return EXIT_CODE.incomplete;
};

/**
 * Validates a `--jq` expression before running a command, captures the
 * command's JSON output, and filters it strictly after computing the verdict so
 * exit codes 0, 1, and 2 are preserved even when the filter yields false/empty.
 */
export const runWithJq = async (
  filter: string,
  work: () => Promise<number>
): Promise<number> => {
  if (filter.trim() === "") {
    return fail("--jq requires a non-empty filter expression.", false);
  }
  const syntaxError = await checkJqFilter(filter);
  if (syntaxError !== undefined) {
    return fail(syntaxError, false);
  }
  const buffer: string[] = [];
  capturedOutput = buffer;
  let exitCode: number;
  try {
    exitCode = await work();
  } finally {
    capturedOutput = null;
  }
  if (buffer.length === 0) {
    return exitCode;
  }
  const raw = buffer.join("\n");
  try {
    JSON.parse(raw);
  } catch {
    return fail("--jq can only filter valid JSON command output.", false);
  }
  const filtered = await filterJson(raw, filter);
  if (!filtered.ok) {
    return fail(filtered.error, false);
  }
  if (filtered.hasOutput) {
    process.stdout.write(`${printable(filtered.text)}\n`);
  }
  return exitCode;
};
