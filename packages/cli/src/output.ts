import { EXIT_CODE } from "@ropes/core";
import { renderOperationFailureJson } from "@ropes/core/render";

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

export const print = (output: string): void => {
  process.stdout.write(`${printable(output)}\n`);
};

export const fail = (message: string, json: boolean): number => {
  const text = json ? renderOperationFailureJson(message) : `rope: ${message}`;
  process.stderr.write(`${printable(text)}\n`);
  return EXIT_CODE.incomplete;
};
