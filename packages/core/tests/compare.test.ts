import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter, Covered } from "../src/adapters/adapter.ts";
import type { CommandRequest } from "../src/commands/command.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fakeAdapter } from "./fake-adapter.ts";

const LINT_ON = "pilot = 0\n[lint]\nenabled = true\n";

interface Asked {
  readonly adapter: Adapter;
  readonly asked: (readonly string[])[];
}

/**
 * A lint adapter whose tool lists `answer` as the files it checks alone.
 * With `takesNamed`, it takes every file named to it outright, as the plan
 * names them, so only its own walk leaves a file out.
 */
const lint = (
  answer: Covered,
  fake: Parameters<typeof fakeAdapter>[0] = {},
  takesNamed = false
): Asked => {
  const asked: (readonly string[])[] = [];
  return {
    adapter: {
      ...fakeAdapter({
        ...fake,
        descriptor: {
          enabledBy: "lint.enabled",
          extensions: [".ts"],
          id: "fake-lint",
          optIn: true,
          tool: "fake-lint",
          ...fake.descriptor,
        },
      }),
      covers: (_root, paths) => {
        asked.push(paths);
        const files =
          paths.length > 0 && paths.every((file) => file.endsWith(".ts"));
        return Promise.resolve(
          takesNamed && files ? { files: paths, ok: true } : answer
        );
      },
    },
    asked,
  };
};

const listing = (...files: string[]): Covered => ({ files, ok: true });

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-compare-")));
  await mkdir(path.join(root, ".git"));
  await Promise.all(
    ["src/a.ts", "src/b.ts", "gen/g.ts", "node_modules/dep/d.ts"].map((file) =>
      Bun.write(path.join(root, file), "export {};\n")
    )
  );
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const READY =
  "Verdict: ready. Ropes checks the same files, and no replaced tool reports a finding Ropes does not.";

const run = async (
  config: string,
  adapters: readonly Adapter[],
  request: Partial<CommandRequest> = {}
) => {
  await Bun.write(path.join(root, "ropes.toml"), config);
  const command = createCommands({ adapters: () => adapters }).compare;
  if (!command) {
    throw new Error("no compare command");
  }
  const response = await command({
    cwd: root,
    json: true,
    paths: [],
    ...request,
  });
  return {
    ...response,
    report:
      request.json === false
        ? undefined
        : CompareReportSchema.parse(JSON.parse(response.output ?? "")),
  };
};

test("the same files both ways is clean", async () => {
  const { adapter, asked } = lint(listing("gen/g.ts", "src/a.ts", "src/b.ts"));
  const { exitCode, report } = await run(LINT_ON, [adapter]);
  expect(exitCode).toBe(0);
  expect(report?.compared).toEqual([
    {
      adapter: "fake-lint",
      both: 3,
      ropesOnly: [],
      status: "same",
      tool: "fake-lint",
      toolOnly: [],
    },
  ]);
  // The plan asks about the files it would hand over, then compare asks
  // what the tool finds on its own.
  expect(asked).toEqual([["gen/g.ts", "src/a.ts", "src/b.ts"], []]);
  const plain = await run(LINT_ON, [adapter], { json: false });
  expect(plain.output).toBe(
    `fake-lint: Ropes and fake-lint on its own check the same 3 files.\n\n${READY}`
  );
  expect(report?.verdict).toBe("ready");
});

test("a difference names each file, the side that checks it and the setting", async () => {
  const { adapter } = lint(
    listing("gen/g.ts", "node_modules/dep/d.ts", "src/a.ts"),
    {},
    true
  );
  const config = `pilot = 0\nexclude = ["gen/**"]\n[lint]\nenabled = true\n`;
  const { exitCode, report } = await run(config, [adapter]);
  expect(exitCode).toBe(1);
  expect(report?.compared).toEqual([
    {
      adapter: "fake-lint",
      both: 1,
      ropesOnly: ["src/b.ts"],
      status: "differs",
      tool: "fake-lint",
      toolOnly: [
        {
          path: "gen/g.ts",
          source: { file: "ropes.toml", key: "exclude", kind: "file" },
          why: "excluded",
        },
        { path: "node_modules/dep/d.ts", why: "unseen" },
      ],
    },
  ]);
  const plain = await run(config, [adapter], { json: false });
  expect(plain.output).toBe(
    [
      "fake-lint: 1 file checked both ways.",
      "  2 files only fake-lint checks on its own:",
      "    gen/g.ts  (`exclude` in ropes.toml leaves it out)",
      "    node_modules/dep/d.ts  (Ropes does not find it, as with a file version control ignores)",
      "  1 file only Ropes hands to fake-lint:",
      "    src/b.ts",
      "",
      "Verdict: not ready. A tool checks a file on its own, or a replaced tool reports a finding, that Ropes does not.",
    ].join("\n")
  );
  expect(report?.verdict).toBe("not-ready");
});

test("a file only Ropes hands over is an addition, and the comparison is ready", async () => {
  const { adapter } = lint(listing("gen/g.ts", "src/a.ts"), {}, true);
  const { exitCode, report } = await run(LINT_ON, [adapter]);
  expect(exitCode).toBe(0);
  expect(report?.verdict).toBe("ready-with-additions");
  expect(report?.compared[0]).toMatchObject({
    ropesOnly: ["src/b.ts"],
    status: "differs",
    toolOnly: [],
  });
  const plain = await run(LINT_ON, [adapter], { json: false });
  expect(plain.output).toEndWith(
    "Verdict: ready with additions. Ropes checks or reports more than the tools do on their own, and loses nothing they cover."
  );
});

test("a check that is off is the reason for every file its tool reads", async () => {
  const { adapter } = lint(listing("src/a.ts"));
  const off = await run("pilot = 0\n[lint]\nenabled = false\n", [adapter]);
  expect(off.exitCode).toBe(1);
  expect(off.report?.compared[0]?.toolOnly).toEqual([
    {
      path: "src/a.ts",
      source: { file: "ropes.toml", key: "lint.enabled", kind: "file" },
      why: "off",
    },
  ]);
  const unset = await run("pilot = 0\n", [adapter]);
  expect(unset.report?.compared[0]?.toolOnly).toEqual([
    { path: "src/a.ts", why: "off" },
  ]);
});

const override = (to: boolean) =>
  `[[overrides]]\npaths = ["gen/**"]\n[overrides.lint]\nenabled = ${to}\n`;

test("an override that switches a check names itself for the files it covers", async () => {
  const { adapter } = lint(listing("gen/g.ts", "src/a.ts", "src/b.ts"));
  const offThere = await run(`${LINT_ON}${override(false)}`, [adapter]);
  expect(offThere.exitCode).toBe(1);
  expect(offThere.report?.compared[0]?.toolOnly).toEqual([
    {
      path: "gen/g.ts",
      source: {
        file: "ropes.toml",
        key: "overrides.0.lint.enabled",
        kind: "file",
      },
      why: "off",
    },
  ]);

  const onThere = await run(`pilot = 0\n${override(true)}`, [adapter]);
  expect(onThere.report?.compared[0]).toMatchObject({
    both: 1,
    toolOnly: [
      { path: "src/a.ts", why: "off" },
      { path: "src/b.ts", why: "off" },
    ],
  });
});

test("a check that is on and handed no file still needs its tool's list", async () => {
  const { adapter } = lint({ ok: false, reason: "fake-lint is not installed" });
  const config = `pilot = 0\ninclude = ["**/*.md"]\n[lint]\nenabled = true\n`;
  const { exitCode, report } = await run(config, [adapter]);
  expect(exitCode).toBe(2);
  expect(report?.compared).toMatchObject([
    { reason: "fake-lint is not installed", status: "incomplete" },
  ]);
});

test("a check on for no file of the run, with no tool, is left out", async () => {
  const { adapter } = lint({ ok: false, reason: "fake-lint is not installed" });
  const config = `${LINT_ON}[[overrides]]\npaths = ["**"]\n[overrides.lint]\nenabled = false\n`;
  const { exitCode, report } = await run(config, [adapter]);
  expect(exitCode).toBe(0);
  expect(report).toMatchObject({ compared: [], notCompared: [] });
});

test("a check handed no file still holds its tool to the range", async () => {
  const { adapter, asked } = lint(listing("src/a.ts"), {
    descriptor: { versionRange: "1.0.0" },
    probe: () => Promise.resolve({ available: true, version: "0.5.0" }),
  });
  const config = `pilot = 0\ninclude = ["**/*.md"]\n[lint]\nenabled = true\n`;
  const { exitCode, report } = await run(config, [adapter]);
  expect(exitCode).toBe(2);
  expect(report?.compared).toMatchObject([
    { reason: "fake-lint 0.5.0 does not satisfy 1.0.0", status: "incomplete" },
  ]);
  expect(asked).toHaveLength(0);
});

test("a tool check would not run as installed is not compared", async () => {
  const { adapter, asked } = lint(listing("gen/g.ts", "src/a.ts", "src/b.ts"), {
    descriptor: { tested: "^1.0.0", versionRange: "1.0.0" },
    probe: () => Promise.resolve({ available: true, version: "1.2.0" }),
  });
  const loose = await run(LINT_ON, [adapter]);
  expect(loose.exitCode).toBe(0);
  const strict = await run(LINT_ON, [adapter], { strict: true });
  expect(strict.exitCode).toBe(2);
  expect(strict.report?.compared).toMatchObject([
    {
      reason: "fake-lint 1.2.0 does not satisfy 1.0.0",
      status: "incomplete",
    },
  ]);
  // Only the loose run asked: once for the plan and once to compare.
  expect(asked).toHaveLength(2);
});

test("a file handed to another tool names the delegation", async () => {
  const { adapter } = lint(listing("gen/g.ts", "src/a.ts", "src/b.ts"));
  const config = `${LINT_ON}[delegates.other]\ndomains = ["lint"]\npaths = ["gen/**"]\n`;
  const { exitCode, report } = await run(config, [adapter]);
  expect(exitCode).toBe(1);
  expect(report?.compared[0]?.toolOnly).toEqual([
    {
      path: "gen/g.ts",
      source: { file: "ropes.toml", key: "delegates.other", kind: "file" },
      why: "delegated",
    },
  ]);
  const plain = await run(config, [adapter], { json: false });
  expect(plain.output).toContain(
    "gen/g.ts  (`delegates.other` in ropes.toml hands it to another tool)"
  );
});

test("an unread list is incomplete for a check that is on, and left out for one that is off", async () => {
  const { adapter } = lint({ ok: false, reason: "fake-lint is not installed" });
  const on = await run(LINT_ON, [adapter]);
  expect(on.exitCode).toBe(2);
  expect(on.report?.compared).toMatchObject([
    { reason: "fake-lint is not installed", status: "incomplete" },
  ]);
  const off = await run("pilot = 0\n", [adapter]);
  expect(off.exitCode).toBe(0);
  expect(off.report).toMatchObject({
    compared: [],
    notCompared: [],
    verdict: "nothing-compared",
  });
  expect(on.report?.verdict).toBe("incomplete");
  const plain = await run("pilot = 0\n", [adapter], { json: false });
  expect(plain.output).toStartWith("Nothing to compare");
});

test("a tool that cannot list its files is named as not compared", async () => {
  const silent = fakeAdapter({
    descriptor: { extensions: [".ts"], id: "fake-format", tool: "fake-fmt" },
  });
  const { adapter } = lint(listing("gen/g.ts", "src/a.ts", "src/b.ts"));
  const { exitCode, report } = await run(LINT_ON, [adapter, silent]);
  expect(exitCode).toBe(0);
  expect(report?.notCompared).toEqual([
    {
      adapter: "fake-format",
      reason: "the tool cannot list the files it checks on its own",
      tool: "fake-fmt",
    },
  ]);
  expect(silent.calls).toEqual([]);
  const plain = await run(LINT_ON, [adapter, silent], { json: false });
  expect(plain.output).toEndWith(
    `Not compared, because the tool cannot list the files it checks on its own: fake-fmt.\n\n${READY} This covers the compared tools only.`
  );
});

test("named paths narrow both sides, and no check runs", async () => {
  const { adapter, asked } = lint(listing("src/a.ts", "src/b.ts"));
  const { exitCode, report } = await run(LINT_ON, [adapter], {
    cwd: path.join(root, "src"),
    paths: ["."],
  });
  expect(exitCode).toBe(0);
  expect(report?.compared).toMatchObject([{ both: 2, status: "same" }]);
  expect(asked).toEqual([["src/a.ts", "src/b.ts"], ["src"]]);
});
