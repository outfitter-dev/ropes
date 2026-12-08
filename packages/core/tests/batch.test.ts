import { expect, test } from "bun:test";

import type { FileOutcome, StepInput } from "../src/adapters/adapter.ts";
import { allIncomplete, inChunks } from "../src/adapters/batch.ts";
import { exec } from "../src/adapters/exec.ts";

test("inChunks isolates a single bad file by retrying apart when allowed", async () => {
  const calls: string[][] = [];
  const start = (part: StepInput): Promise<FileOutcome[]> => {
    calls.push([...part.paths]);
    if (part.paths.includes("bad.ts") && part.paths.length > 1) {
      return Promise.resolve(allIncomplete(part, "batch crashed"));
    }
    return Promise.resolve(
      part.paths.map((file) =>
        file === "bad.ts"
          ? {
              findings: [],
              path: file,
              reason: "unreadable",
              status: "incomplete",
            }
          : { findings: [], path: file, status: "passed" }
      )
    );
  };
  const outcomes = await inChunks(
    { package: ".", paths: ["a.ts", "bad.ts", "b.ts"], root: "." },
    start
  );
  expect(calls).toEqual([
    ["a.ts", "bad.ts", "b.ts"],
    ["a.ts"],
    ["bad.ts"],
    ["b.ts"],
  ]);
  expect(outcomes.map((o) => [o.path, o.status])).toEqual([
    ["a.ts", "passed"],
    ["bad.ts", "incomplete"],
    ["b.ts", "passed"],
  ]);
});

test("inChunks skips per-file retry fan-out on verified chunk-wide config failures", async () => {
  const calls: string[][] = [];
  const start = (part: StepInput): Promise<FileOutcome[]> => {
    calls.push([...part.paths]);
    return Promise.resolve(
      allIncomplete(part, "the compiler config tsconfig.json has an error: bad")
    );
  };
  const outcomes = await inChunks(
    { package: ".", paths: ["a.ts", "b.ts", "c.ts"], root: "." },
    start,
    { retryApart: () => false }
  );
  expect(calls).toEqual([["a.ts", "b.ts", "c.ts"]]);
  expect(outcomes.every((o) => o.status === "incomplete")).toBe(true);
});

test("exec strips FORCE_COLOR and sets NO_COLOR so engine parsers stay clean", async () => {
  const originalForce = Bun.env.FORCE_COLOR;
  const originalNoColor = Bun.env.NO_COLOR;
  Bun.env.FORCE_COLOR = "1";
  delete Bun.env.NO_COLOR;
  try {
    const result = await exec([
      process.execPath,
      "-e",
      "console.log(JSON.stringify({ force: process.env.FORCE_COLOR ?? null, noColor: process.env.NO_COLOR ?? null }))",
    ]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ force: null, noColor: "1" });
  } finally {
    if (originalForce === undefined) {
      delete Bun.env.FORCE_COLOR;
    } else {
      Bun.env.FORCE_COLOR = originalForce;
    }
    if (originalNoColor === undefined) {
      delete Bun.env.NO_COLOR;
    } else {
      Bun.env.NO_COLOR = originalNoColor;
    }
  }
});
