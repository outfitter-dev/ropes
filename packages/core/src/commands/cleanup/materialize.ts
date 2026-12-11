import { mkdir } from "node:fs/promises";
import path from "node:path";

import { runConcurrent } from "../../runner/concurrent.ts";
import { spawnGit } from "./git.ts";
import type { Entry } from "./git.ts";

const NEWLINE = 10;
const SIZE_PATTERN = /^\d+$/u;

interface ByteReader {
  readonly cancel: () => Promise<void>;
  readonly hasMore: () => Promise<boolean>;
  readonly pipeBytes: (
    count: number,
    onChunk: (slice: Uint8Array) => Promise<void>
  ) => Promise<void>;
  readonly readByte: () => Promise<number | null>;
  readonly readLine: () => Promise<string>;
}

const createByteReader = (stream: ReadableStream<Uint8Array>): ByteReader => {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let chunk: Uint8Array = new Uint8Array();
  let offset = 0;

  const ensure = async (): Promise<boolean> => {
    while (offset >= chunk.length) {
      const next = await reader.read();
      if (next.done) {
        return false;
      }
      chunk = next.value;
      offset = 0;
    }
    return true;
  };

  return {
    cancel: async () => {
      try {
        await reader.cancel();
      } catch {
        // Ignore stream cancellation errors during teardown.
      }
    },
    hasMore: ensure,
    pipeBytes: async (count, onChunk) => {
      let remaining = count;
      while (remaining > 0) {
        if (!(await ensure())) {
          throw new Error(
            "Cannot read immutable Git input: truncated cat-file batch payload."
          );
        }
        const take = Math.min(remaining, chunk.length - offset);
        await onChunk(chunk.subarray(offset, offset + take));
        offset += take;
        remaining -= take;
      }
    },
    readByte: async () => {
      if (!(await ensure())) {
        return null;
      }
      const value = chunk[offset] ?? null;
      offset += 1;
      return value;
    },
    readLine: async () => {
      const parts: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        if (!(await ensure())) {
          throw new Error(
            "Cannot read immutable Git input: truncated cat-file batch header."
          );
        }
        const newline = chunk.indexOf(NEWLINE, offset);
        if (newline !== -1) {
          const piece = chunk.subarray(offset, newline);
          offset = newline + 1;
          if (parts.length === 0) {
            return decoder.decode(piece);
          }
          const combined = new Uint8Array(total + piece.length);
          let cursor = 0;
          for (const part of parts) {
            combined.set(part, cursor);
            cursor += part.length;
          }
          combined.set(piece, cursor);
          return decoder.decode(combined);
        }
        const tail = chunk.subarray(offset);
        parts.push(tail);
        total += tail.length;
        offset = chunk.length;
      }
    },
  };
};

const parseHeader = (header: string, expected: string): number => {
  const parts = header.split(" ");
  const [oid, kind, sizeText] = parts;
  const size =
    sizeText !== undefined && SIZE_PATTERN.test(sizeText)
      ? Number(sizeText)
      : Number.NaN;
  if (
    parts.length !== 3 ||
    oid !== expected ||
    kind !== "blob" ||
    !Number.isSafeInteger(size)
  ) {
    throw new Error(
      `Cannot read immutable Git input: unexpected object header "${header}".`
    );
  }
  return size;
};

const closeWriters = async (
  writers: readonly ReturnType<ReturnType<typeof Bun.file>["writer"]>[]
): Promise<void> => {
  const settled = await Promise.allSettled(
    writers.map(async (writer) => {
      await writer.end();
    })
  );
  const failure = settled.find((item) => item.status === "rejected");
  if (failure?.status === "rejected") {
    throw failure.reason;
  }
};

const streamBlob = async (
  reader: ByteReader,
  size: number,
  targets: readonly string[]
): Promise<void> => {
  if (size === 0) {
    if ((await reader.readByte()) !== NEWLINE) {
      throw new Error(
        "Cannot read immutable Git input: truncated cat-file batch payload."
      );
    }
    await runConcurrent(targets, 16, async (target) => {
      await Bun.write(target, new Uint8Array());
    });
    return;
  }
  const writers = targets.map((target) => Bun.file(target).writer());
  try {
    await reader.pipeBytes(size, async (slice) => {
      await Promise.all(
        writers.map(async (writer) => {
          await writer.write(slice);
        })
      );
    });
    if ((await reader.readByte()) !== NEWLINE) {
      throw new Error(
        "Cannot read immutable Git input: truncated cat-file batch payload."
      );
    }
  } catch (error) {
    await Promise.allSettled(
      writers.map(async (writer) => {
        await writer.end();
      })
    );
    throw error;
  }
  await closeWriters(writers);
};

const groupTargets = (
  entries: readonly Entry[],
  destination: string
): Map<string, string[]> => {
  const byObject = new Map<string, string[]>();
  for (const entry of entries) {
    const target = path.join(destination, entry.file);
    const list = byObject.get(entry.object);
    if (list === undefined) {
      byObject.set(entry.object, [target]);
    } else {
      list.push(target);
    }
  }
  return byObject;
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
  const byObject = groupTargets(entries, destination);
  const objects = [...byObject.keys()];
  const dirs = new Set<string>([path.join(destination, ".git")]);
  for (const entry of entries) {
    dirs.add(path.dirname(path.join(destination, entry.file)));
  }
  await runConcurrent([...dirs], 16, async (dir) => {
    await mkdir(dir, { recursive: true });
  });
  const child = spawnGit(
    cwd,
    ["cat-file", "--batch"],
    objects.map((object) => `${object}\n`).join("")
  );
  const stderrPromise = new Response(child.stderr).text();
  const reader = createByteReader(child.stdout);
  try {
    for (const object of objects) {
      const size = parseHeader(await reader.readLine(), object);
      await streamBlob(reader, size, byObject.get(object) ?? []);
    }
    if (await reader.hasMore()) {
      throw new Error(
        "Cannot read immutable Git input: trailing cat-file batch output."
      );
    }
    const [stderr, code] = await Promise.all([stderrPromise, child.exited]);
    if (code !== 0) {
      throw new Error(`Cannot read immutable Git input: ${stderr.trim()}`);
    }
  } catch (error) {
    await reader.cancel();
    child.kill();
    await Promise.allSettled([stderrPromise, child.exited]);
    throw error;
  }
};
