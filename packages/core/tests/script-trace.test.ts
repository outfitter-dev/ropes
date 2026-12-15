import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { tracePackageScript } from "../src/index.ts";
import type { ScriptStep } from "../src/index.ts";

test("traces lifecycle hooks and repeated nested scripts in invocation order", () => {
  expect(
    tracePackageScript({
      scripts: {
        check: "bun run lint && bun run lint",
        lint: "oxlint --deny-warnings .",
        postcheck: "echo checked",
        postlint: "echo linted",
        precheck: "echo preparing",
        prelint: "echo linting",
      },
    })
  ).toEqual([
    {
      chain: ["check", "precheck"],
      command: "echo preparing",
      status: "command",
    },
    ...Array.from({ length: 2 }, (): ScriptStep[] => [
      {
        chain: ["check", "lint", "prelint"],
        command: "echo linting",
        status: "command",
      },
      {
        chain: ["check", "lint"],
        command: "oxlint --deny-warnings .",
        status: "command",
      },
      {
        chain: ["check", "lint", "postlint"],
        command: "echo linted",
        status: "command",
      },
    ]).flat(),
    {
      chain: ["check", "postcheck"],
      command: "echo checked",
      status: "command",
    },
  ]);
});

test("accepts an explicit root and preserves flags on command leaves", () => {
  expect(
    tracePackageScript(
      { scripts: { quality: "tsc --noEmit -p . && oxfmt --check src tests" } },
      "quality"
    )
  ).toEqual([
    {
      chain: ["quality"],
      command: "tsc --noEmit -p .",
      status: "command",
    },
    {
      chain: ["quality"],
      command: "oxfmt --check src tests",
      status: "command",
    },
  ]);
});

test("reports a missing referenced script with its full chain", () => {
  expect(tracePackageScript({ scripts: { check: "bun run missing" } })).toEqual(
    [{ chain: ["check", "missing"], command: "", status: "missing" }]
  );
});

test("stops recursive references while retaining following commands", () => {
  const result = tracePackageScript({
    scripts: { check: "bun run lint && bun test", lint: "bun run check" },
  });
  expect(result).toEqual([
    { chain: ["check", "lint", "check"], command: "", status: "cycle" },
    { chain: ["check"], command: "bun test", status: "command" },
  ]);
});

test("does not invent missing scripts from Object prototype properties", () => {
  expect(
    tracePackageScript({ scripts: { check: "bun run constructor" } })
  ).toEqual([
    { chain: ["check", "constructor"], command: "", status: "missing" },
  ]);
});

test("keeps unsupported shell and forwarded invocation arguments opaque", () => {
  const commands = [
    'echo "first && second"',
    "test -d node_modules || ./scripts/bootstrap.sh",
    "bun run lint --fix",
    "bun run --cwd apps/showcase typecheck",
    "bun --cwd apps/showcase run typecheck",
    "bun --filter=web lint",
    "bun --workspaces run lint",
    "bun -F web lint",
    "echo $(bun run lint)",
    "bun test | tee report.txt",
    "bun test\nbun test",
  ];
  for (const command of commands) {
    expect(tracePackageScript({ scripts: { check: command } })).toEqual([
      { chain: ["check"], command, status: "opaque" },
    ]);
  }
});

test("reports malformed manifests and script values without throwing", () => {
  for (const manifest of [
    null,
    [],
    { scripts: [] },
    { scripts: { check: 42 } },
  ]) {
    expect(tracePackageScript(manifest).map((entry) => entry.status)).toEqual([
      "invalid",
    ]);
  }
});

test("records an executable payload without running it", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "ropes-script-trace-"));
  try {
    // Expand Windows short names such as RUNNER~1 before tracing a literal.
    const marker = path.join(await realpath(directory), "executed");
    const command = `touch ${marker.replaceAll(path.sep, "/")}`;
    expect(tracePackageScript({ scripts: { check: command } })).toEqual([
      { chain: ["check"], command, status: "command" },
    ]);
    expect(await Bun.file(marker).exists()).toBe(false);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("bounds chain depth and repeated expansion with a visible limit", () => {
  const scripts = Object.fromEntries(
    Array.from({ length: 40 }, (_, n) => [String(n), `bun run ${n + 1}`])
  );
  expect(
    tracePackageScript({ scripts }, "0").map((step) => step.status)
  ).toEqual(["limit"]);
  const check = Array.from({ length: 300 }, () => "bun run lint").join(" && ");
  const steps = tracePackageScript({ scripts: { check, lint: "oxlint ." } });
  expect(steps).toHaveLength(257);
  expect(steps.at(-1)?.status).toBe("limit");
});

test("keeps a filtered workspace call opaque beside an ordinary command", () => {
  const scripts = {
    check: "bun --filter web lint && bun test",
    lint: "oxlint .",
  };
  expect(tracePackageScript({ scripts })).toEqual([
    { chain: ["check"], command: "bun --filter web lint", status: "opaque" },
    { chain: ["check"], command: "bun test", status: "command" },
  ]);
});
