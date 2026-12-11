import { mkdir } from "node:fs/promises";
import path from "node:path";

import { runConcurrent } from "../../runner/concurrent.ts";
import { gitWith } from "./git.ts";
import type { Entry } from "./git.ts";

const NEWLINE = 10;

const parseBatchBlobs = (
  output: Uint8Array,
  objects: readonly string[]
): Map<string, Uint8Array> => {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const blobs = new Map<string, Uint8Array>();
  let offset = 0;
  for (const expected of objects) {
    const newline = output.indexOf(NEWLINE, offset);
    if (newline === -1) {
      throw new Error(
        "Cannot read immutable Git input: truncated cat-file batch header."
      );
    }
    const header = decoder.decode(output.subarray(offset, newline));
    const parts = header.split(" ");
    const [oid, kind, sizeText] = parts;
    const size = Number(sizeText);
    if (
      parts.length !== 3 ||
      oid !== expected ||
      kind !== "blob" ||
      !Number.isSafeInteger(size) ||
      size < 0
    ) {
      throw new Error(
        `Cannot read immutable Git input: unexpected object header "${header}".`
      );
    }
    const start = newline + 1;
    const end = start + size;
    if (end >= output.length || output[end] !== NEWLINE) {
      throw new Error(
        "Cannot read immutable Git input: truncated cat-file batch payload."
      );
    }
    blobs.set(expected, output.subarray(start, end));
    offset = end + 1;
  }
  if (offset !== output.length) {
    throw new Error(
      "Cannot read immutable Git input: trailing cat-file batch output."
    );
  }
  return blobs;
};

/** Materialize only immutable blobs. Hooks, filters, links and submodules never run. */
export const materialize = async (
  cwd: string,
  entries: readonly Entry[],
  destination: string
): Promise<void> => {
  if (entries.length === 0) {
    await mkdir(path.join(destination, ".git"), { recursive: true });
    return;
  }
  const objects = [...new Set(entries.map((entry) => entry.object))];
  const dirs = new Set<string>([path.join(destination, ".git")]);
  for (const entry of entries) {
    dirs.add(path.dirname(path.join(destination, entry.file)));
  }
  const [, raw] = await Promise.all([
    Promise.all([...dirs].map((dir) => mkdir(dir, { recursive: true }))),
    gitWith(
      cwd,
      ["cat-file", "--batch"],
      objects.map((object) => `${object}\n`).join("")
    ),
  ]);
  const blobs = parseBatchBlobs(raw, objects);
  await runConcurrent(entries, 16, async (entry) => {
    const content = blobs.get(entry.object);
    if (content === undefined) {
      throw new Error(
        `Cannot read immutable Git input: missing blob ${entry.object}.`
      );
    }
    await Bun.write(path.join(destination, entry.file), content);
  });
};
