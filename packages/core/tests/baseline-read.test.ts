import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { readBaseline } from "../src/commands/baseline.ts";
import { BASELINE_FILE } from "../src/contracts/baseline.ts";

const withRecord = async <T>(
  text: string | undefined,
  body: (root: string) => Promise<T>
): Promise<T> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-baseline-"));
  try {
    if (text !== undefined) {
      await Bun.write(path.join(root, BASELINE_FILE), text);
    }
    return await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const errorOf = (text: string): Promise<string> =>
  withRecord(text, async (root) => {
    const read = await readBaseline(root);
    if (read.ok) {
      throw new Error("expected the record to be refused");
    }
    return read.error;
  });

test("no file is no record", async () => {
  expect(await withRecord(undefined, readBaseline)).toEqual({
    ok: true,
    value: undefined,
  });
});

test("a record is read with the digest of its exact bytes", async () => {
  const text = JSON.stringify({
    entries: { "docs/a.md": { "rumdl/MD013": 2 } },
    version: 0,
  });
  const read = await withRecord(text, readBaseline);
  if (!read.ok || read.value === undefined) {
    throw new Error("expected a record");
  }
  expect(read.value.file).toBe(BASELINE_FILE);
  expect(read.value.sha256).toBe(
    new Bun.CryptoHasher("sha256").update(text).digest("hex")
  );
  expect(read.value.entries.get("docs/a.md")).toEqual({ "rumdl/MD013": 2 });
});

test.each([
  ["text that is not JSON", "{", "this is not JSON"],
  ["an unknown version", '{"version":1,"entries":{}}', "the file states 1"],
  ["no version", '{"entries":{}}', "the file states none"],
  [
    "a count of zero",
    '{"version":0,"entries":{"a.md":{"rumdl/MD013":0}}}',
    "entries.a.md.rumdl/MD013",
  ],
  [
    "a key that names no tool",
    '{"version":0,"entries":{"a.md":{"MD013":1}}}',
    '"MD013" is not a rule',
  ],
  [
    "a file the tool could not read",
    '{"version":0,"entries":{"a.md":{"rumdl/syntax":1}}}',
    '"rumdl/syntax" cannot be recorded',
  ],
  [
    "a report Ropes makes",
    '{"version":0,"entries":{"a.md":{"rumdl/ropes/preset-dependency":1}}}',
    "cannot be recorded",
  ],
  [
    "a path outside the repository",
    '{"version":0,"entries":{"../a.md":{"rumdl/MD013":1}}}',
    "is not a path inside the repository",
  ],
  [
    "a path with a drive letter",
    '{"version":0,"entries":{"C:/repo/a.md":{"rumdl/MD013":1}}}',
    "is not a path inside the repository",
  ],
  [
    "an absolute path",
    '{"version":0,"entries":{"/a.md":{"rumdl/MD013":1}}}',
    "is not a path inside the repository",
  ],
])("%s is refused, never guessed at", async (_name, text, expected) => {
  const error = await errorOf(text);
  expect(error).toStartWith(`${BASELINE_FILE}: `);
  expect(error).toContain(expected);
});
