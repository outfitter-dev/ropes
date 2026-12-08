import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Adapter, Covered } from "../src/adapters/adapter.ts";
import type { CommandRequest } from "../src/commands/command.ts";
import { createCommands } from "../src/commands/registry.ts";
import {
  decodePlan,
  decodeResult,
  WirePlanSchema,
  WireResultSchema,
} from "../src/contracts/wire.ts";
import { fakeAdapter } from "./fake-adapter.ts";
import type { FakeAdapter } from "./fake-adapter.ts";

const FORMAT_ON = "pilot = 0\n[format]\nenabled = true\n";

type Fake = Parameters<typeof fakeAdapter>[0];

/** A formatter whose tool takes the named files `takes` lets through. */
const formatter = (
  takes: (paths: readonly string[]) => Covered,
  fake: Fake = {}
): { adapter: FakeAdapter & Adapter; asked: (readonly string[])[] } => {
  const asked: (readonly string[])[] = [];
  const base = fakeAdapter({
    ...fake,
    descriptor: {
      enabledBy: "format.enabled",
      extensions: [".ts"],
      formats: true,
      id: "fake-fmt",
      optIn: true,
      tool: "fake-fmt",
      ...fake.descriptor,
    },
  });
  return {
    adapter: Object.assign(base, {
      covers: (_root: string, paths: readonly string[]) => {
        asked.push(paths);
        return Promise.resolve(takes(paths));
      },
    }),
    asked,
  };
};

const without =
  (...left: string[]) =>
  (paths: readonly string[]): Covered => ({
    files: paths.filter((file) => !left.includes(file)),
    ok: true,
  });

let root = "";
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-ignores-")));
  await mkdir(path.join(root, ".git"));
  await Promise.all(
    ["src/a.ts", "skills/s.ts"].map((file) =>
      Bun.write(path.join(root, file), "export {};\n")
    )
  );
  await Bun.write(path.join(root, "rope.toml"), FORMAT_ON);
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const run = async (
  verb: "check" | "doctor" | "explain" | "fix",
  adapters: readonly Adapter[],
  request: Partial<CommandRequest> = {}
) => {
  const command = createCommands({ adapters: () => adapters })[verb];
  if (!command) {
    throw new Error(`no ${verb} command`);
  }
  return await command({ cwd: root, json: true, paths: [], ...request });
};

const stepsAt = (output: string | undefined, file: string) => {
  const plan = decodePlan(WirePlanSchema.parse(JSON.parse(output ?? "")));
  return plan.paths.find((entry) => entry.path === file);
};

test("a file the tool leaves out gets no step, and explain says so", async () => {
  const { adapter, asked } = formatter(without("skills/s.ts"));
  const explained = await run("explain", [adapter]);
  expect(asked).toEqual([["skills/s.ts", "src/a.ts"]]);
  expect(stepsAt(explained.output, "skills/s.ts")).toMatchObject({
    ignored: [{ adapter: "fake-fmt", tool: "fake-fmt" }],
    steps: [],
  });
  const kept = stepsAt(explained.output, "src/a.ts");
  expect(kept?.ignored).toBeUndefined();
  expect(kept?.steps.map((step) => step.adapter)).toEqual(["fake-fmt"]);
  const plain = await run("explain", [adapter], {
    json: false,
    paths: ["skills/s.ts"],
  });
  expect(plain.output).toContain(
    "  fake-fmt not run: fake-fmt leaves this file out by its own ignore settings or config"
  );
  expect(adapter.batches).toEqual([]);
});

test("check and fix run the same plan, and the file is never incomplete", async () => {
  for (const verb of ["check", "fix"] as const) {
    const { adapter } = formatter(without("skills/s.ts"));
    // eslint-disable-next-line no-await-in-loop
    const ran = await run(verb, [adapter]);
    expect(ran.exitCode).toBe(0);
    if (verb === "check") {
      const result = decodeResult(
        WireResultSchema.parse(JSON.parse(ran.output ?? ""))
      );
      expect(result.outcome).toBe("clean");
      expect(result.steps.map((step) => step.path)).toEqual(["src/a.ts"]);
    }
    expect(adapter.batches.flatMap((batch) => batch.paths)).toEqual([
      "src/a.ts",
    ]);
  }
});

test("the fallback formatter does not take over a file the tool leaves out", async () => {
  const { adapter } = formatter(without("skills/s.ts"));
  const fallback = fakeAdapter({
    descriptor: {
      enabledBy: "editor.enabled",
      extensions: ["*"],
      fallbackFormat: true,
      id: "fake-text",
      tool: "fake-text",
    },
  });
  const explained = await run("explain", [adapter, fallback], {
    paths: ["skills/s.ts", "src/a.ts"],
  });
  expect(stepsAt(explained.output, "skills/s.ts")?.steps).toEqual([]);
});

test("a list that cannot be read decides nothing", async () => {
  const { adapter } = formatter(() => ({ ok: false, reason: "no list" }));
  const explained = await run("explain", [adapter]);
  const entry = stepsAt(explained.output, "skills/s.ts");
  expect(entry?.ignored).toBeUndefined();
  expect(entry?.steps).toHaveLength(1);
});

test("a tool the runner would not accept is not asked", async () => {
  const { adapter, asked } = formatter(without("skills/s.ts"), {
    descriptor: { versionRange: "1.0.0" },
    probe: () => Promise.resolve({ available: true, version: "0.5.0" }),
  });
  const explained = await run("explain", [adapter]);
  expect(asked).toEqual([]);
  expect(stepsAt(explained.output, "skills/s.ts")?.steps).toHaveLength(1);
  const checked = await run("check", [adapter]);
  expect(checked.exitCode).toBe(2);
});

test("doctor does not ask a tool, which would load its config", async () => {
  const { adapter, asked } = formatter(without("skills/s.ts"));
  await run("doctor", [adapter]);
  expect(asked).toEqual([]);
});

test("a kept file git ignores is asked about once it is there", async () => {
  await Bun.$`git init -q`.cwd(root).quiet();
  await Bun.write(path.join(root, ".gitignore"), "gen/\n");
  const owns = { descriptor: { owns: ["gen/kept.ts"] } };
  const before = formatter(without("gen/kept.ts"), owns);
  await run("explain", [before.adapter]);
  expect(before.asked.flat()).not.toContain("gen/kept.ts");
  await Bun.write(path.join(root, "gen/kept.ts"), "export {};\n");
  const after = formatter(without("gen/kept.ts"), owns);
  const explained = await run("explain", [after.adapter]);
  expect(after.asked.flat()).toContain("gen/kept.ts");
  expect(stepsAt(explained.output, "gen/kept.ts")).toMatchObject({
    ignored: [{ adapter: "fake-fmt", tool: "fake-fmt" }],
    steps: [],
  });
});

test("a linked file is not asked about, so its step stays planned", async () => {
  await Bun.$`git init -q`.cwd(root).quiet();
  await symlink("src/a.ts", path.join(root, "link.ts"));
  const { adapter, asked } = formatter(without("link.ts"));
  const explained = await run("explain", [adapter]);
  expect(asked.flat()).not.toContain("link.ts");
  const entry = stepsAt(explained.output, "link.ts");
  expect(entry?.ignored).toBeUndefined();
  expect(entry?.steps).toHaveLength(1);
});
