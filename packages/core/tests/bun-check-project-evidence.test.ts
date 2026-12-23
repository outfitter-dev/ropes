import { expect, test } from "bun:test";
import path from "node:path";

import { bunCheckAdapter } from "../src/adapters/bun-check/adapter.ts";
import { runCheck } from "../src/commands/check.ts";
import { runExplain } from "../src/commands/explain.ts";
import { runTrace } from "../src/commands/trace.ts";
import { parseConfigTable } from "../src/config/parse.ts";
import {
  config,
  deps,
  members,
  project,
  projectTest,
  write,
} from "./bun-check-project-fixture.ts";
import { fakeCommand } from "./fake-command.ts";

test("a project needs an explicit opt-in and canonical repository-relative prerequisites", () => {
  const enabled = true;
  const projects = ["tsconfig.json"];
  for (const typescript of [
    { projects },
    { enabled: false, projects },
    { enabled, projects: [] },
    { enabled, required_inputs: ["dist/a.d.ts"] },
    { enabled, projects: ["../not-local.json"] },
    { enabled, projects, required_inputs: ["../outside.d.ts"] },
    { enabled, projects, required_inputs: ["/outside.d.ts"] },
  ]) {
    expect(
      parseConfigTable(
        { pilot: 0, typescript },
        { file: "ropes.toml", prefix: "" }
      ).ok
    ).toBe(false);
  }
});

projectTest(
  "a static trace cannot silently substitute an ordinary file plan",
  async ({ root }) => {
    let probes = 0;
    const adapter = bunCheckAdapter({ configFile: "tsconfig.json" });
    const traced = await runTrace(
      { cwd: root, paths: [] },
      {
        adapters: () => [
          {
            ...adapter,
            probe: () => {
              probes += 1;
              return Promise.resolve({ available: true, version: "1.4.4" });
            },
          },
        ],
      }
    );
    expect(probes).toBe(0);
    expect(traced.ok ? "inaccurate trace" : traced.error).toMatch(
      /project.*rope explain/iu
    );
  }
);

projectTest(
  "an incompatible compiler cannot enumerate a project before the version check",
  async ({ root }) => {
    const marker = path.join(root, "launched");
    const command = await fakeCommand(
      path.join(root, "pinned"),
      `if(process.argv.includes("--version")) console.log("1.4.5"); else await Bun.write(${JSON.stringify(marker)}, "ran");`
    );
    const checked = await runCheck(
      { cwd: root, paths: [], strict: true },
      {
        adapters: () => [
          bunCheckAdapter({
            command,
            configFile: "tsconfig.json",
            version: "1.4.4",
          }),
        ],
      }
    );
    expect(checked.ok ? "unexpected success" : checked.error).toContain(
      "1.4.4"
    );
    expect(await Bun.file(marker).exists()).toBe(false);
  }
);

projectTest(
  "a large project uses only two compiler starts for listing and checking, with no file chunks or script fallback",
  async ({ root }) => {
    await Promise.all(
      Array.from({ length: 205 }, (_, i) =>
        write(root, `dist/${i}.d.ts`, `declare const d${i}: number;\n`)
      )
    );
    const log = path.join(root, "calls.log");
    const command = await fakeCommand(
      path.join(root, "compiler"),
      `
    import { appendFile } from "node:fs/promises";
    const args=process.argv.slice(2);
    if (!args.includes("--version")) await appendFile(${JSON.stringify(log)}, JSON.stringify(args)+"\\n");
    const proc=Bun.spawn([process.execPath,...args],{stdout:"inherit",stderr:"inherit"});
    process.exitCode=await proc.exited;
  `
    );
    const result = await runCheck(
      { cwd: root, paths: [] },
      {
        adapters: () => [
          bunCheckAdapter({ command, configFile: "tsconfig.json" }),
        ],
      }
    );
    expect(result.ok && result.value.outcome).toBe("clean");
    expect(result.ok && result.value.steps.length).toBe(members.length + 205);
    const text = await Bun.file(log).text();
    const calls = text
      .trim()
      .split("\n")
      .map((line): unknown => JSON.parse(line));
    expect(calls).toEqual([
      [
        "check",
        "--no-script",
        "--no-pretty",
        "--listFilesOnly",
        "-p",
        "tsconfig.json",
      ],
      [
        "check",
        "--no-script",
        "--no-pretty",
        "--all",
        "--noCheck",
        "false",
        "-p",
        "tsconfig.json",
        "--listFiles",
      ],
    ]);
  }
);

projectTest(
  "ignored files and generated declarations stay out of a formatter's batch",
  async ({ root }) => {
    await write(
      root,
      "ropes.toml",
      `${config}\n[format]\nenabled = true\npreset = false\n`
    );
    const explained = await runExplain({ cwd: root, paths: [] }, deps, false);
    if (!explained.ok) {
      throw new Error(explained.error);
    }
    const writers = explained.value.plan.batches
      .filter((batch) => batch.writes)
      .flatMap((batch) => batch.paths);
    expect(writers).toContain("lib/imported.ts");
    expect(writers).not.toContain("dist/generated.d.ts");
    expect(writers).not.toContain("tracked.d.ts");
  }
);

projectTest(
  "a malformed import, a missing mandatory input or an additional project cannot pass",
  async ({ root }) => {
    const request = { cwd: root, paths: [] };
    await write(
      root,
      "ropes.toml",
      config.replace('["tsconfig.json"]', '["tsconfig.json","second.json"]')
    );
    const multiple = await runCheck(request, deps);
    expect(multiple.ok ? "unexpected success" : multiple.error).toContain(
      "readable, local second.json"
    );
    await write(root, "ropes.toml", config);
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({
        ...project,
        include: ["packages/**/*.ts", "tracked.d.ts"],
      })
    );
    const omitted = await runCheck(request, deps);
    expect(omitted.ok ? "unexpected success" : omitted.error).toContain(
      "dist/generated.d.ts"
    );
    await write(root, "tsconfig.json", JSON.stringify(project));
    await write(root, "lib/imported.ts", "export const missing = ;\n");
    const invalid = await runCheck(request, deps);
    expect(invalid.ok ? "unexpected success" : invalid.error).toMatch(
      /imported\.ts.*TS\d+/u
    );
  }
);
