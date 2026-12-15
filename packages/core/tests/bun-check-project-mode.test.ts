import { expect } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

import { runCheck } from "../src/commands/check.ts";
import { runCompare } from "../src/commands/compare.ts";
import { runExplain } from "../src/commands/explain.ts";
import { runFix } from "../src/commands/fix.ts";
import { prepare } from "../src/commands/prepare.ts";
import { toolIgnores } from "../src/commands/tool-ignores.ts";
import { runPlan } from "../src/runner/run.ts";
import {
  deps,
  members,
  project,
  projectTest,
  write,
} from "./bun-check-project-fixture.ts";

projectTest(
  "a complete project is one read-only batch across packages and Git ignores",
  async ({ root, files }) => {
    const requested = { cwd: root, paths: [] };
    const before = await files();
    const explained = await runExplain(requested, deps, false);
    if (!explained.ok) {
      throw new Error(explained.error);
    }
    const { plan } = explained.value;
    expect(plan.batches).toMatchObject([
      {
        adapter: "bun-check",
        paths: members,
        project: "tsconfig.json",
        unit: "workspace",
        writes: false,
      },
    ]);
    const checked = await runCheck(requested, deps);
    const fixed = await runFix(requested, deps);
    expect(checked.ok && checked.value.outcome).toBe("clean");
    expect(fixed.ok && fixed.value.result.outcome).toBe("clean");
    expect(checked.ok && checked.value.plan.batches).toEqual(plan.batches);
    expect(fixed.ok && fixed.value.result.plan.batches).toEqual(plan.batches);
    expect(await files()).toEqual(before);
  }
);

projectTest(
  "a project preview uses its installed declarations and preserves the checkout",
  async ({ root, files }) => {
    await write(
      root,
      "packages/local/index.d.ts",
      "export declare const local: string;\n"
    );
    await write(
      root,
      "packages/local/package.json",
      '{"name":"@app/local","types":"index.d.ts"}'
    );
    const scope = path.join(root, "node_modules/@app");
    await mkdir(scope, { recursive: true });
    await symlink(
      path.join(root, "packages/local"),
      path.join(scope, "local"),
      "junction"
    );
    await write(
      root,
      "node_modules/example/index.d.ts",
      "export declare const value: string;\n"
    );
    await write(
      root,
      "node_modules/example/package.json",
      '{"name":"example","types":"index.d.ts"}'
    );
    await write(
      root,
      "lib/imported.ts",
      'export { default as data } from "../data.json";\nexport { value } from "example";\nexport { local } from "@app/local";\n'
    );
    const before = await files();
    const actual = await runCheck({ cwd: root, paths: [] }, deps);
    expect(actual.ok && actual.value.outcome).toBe("clean");
    const preview = await runFix({ cwd: root, dryRun: true, paths: [] }, deps);
    expect(preview.ok && preview.value.result.outcome).toBe("clean");
    expect(preview.ok && preview.value.changed).toEqual([]);
    expect(await files()).toEqual(before);
  }
);

projectTest(
  "the project reports an imported error, a declaration error and a broken use of a generated type",
  async ({ root }) => {
    await write(
      root,
      "lib/imported.ts",
      'export { default as data } from "../data.json";\nexport const broken: number = "text";\n'
    );
    await write(
      root,
      "dist/generated.d.ts",
      "declare const emitted: number;\ntype Output = Missing;\n"
    );
    const result = await runCheck({ cwd: root, paths: [] }, deps);
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.value.outcome).toBe("findings");
    expect(
      result.value.steps.flatMap((step) =>
        step.findings.map((finding) => [finding.path, finding.rule])
      )
    ).toEqual([
      ["dist/generated.d.ts", "TS2304"],
      ["lib/imported.ts", "TS2322"],
      ["packages/app/src/app.ts", "TS2322"],
    ]);
  }
);

projectTest(
  "the required comparison agrees with both compilers including local data",
  async ({ root }) => {
    const result = await runCompare(
      { cwd: root, paths: [], requireAdapters: ["bun-check"] },
      deps
    );
    if (!result.ok) {
      throw new Error(result.error);
    }
    expect(result.value.adoption?.[0]?.status).toBe("covered");
    expect(
      result.value.findings.find((a) => a.adapter === "bun-check")
    ).toMatchObject({ files: members.length, status: "same" });
    expect(
      result.value.compared.find((a) => a.adapter === "bun-check")
    ).toMatchObject({ both: members.length, status: "same" });
  },
  ["bun", "git", "tsc"]
);

projectTest(
  "changing the program between planning and execution invalidates the batch",
  async ({ root }) => {
    const prepared = await prepare(
      { cwd: root, paths: [] },
      deps,
      false,
      undefined,
      toolIgnores
    );
    if (!prepared.ok) {
      throw new Error(prepared.error);
    }
    await write(root, "dist/another.d.ts", "declare const another: string;\n");
    const { plan, adapters } = prepared.value;
    const result = await runPlan(plan, adapters, { mode: "check" });
    expect(result.outcome).toBe("incomplete");
    expect(result.steps[0]?.reason).toContain("another.d.ts");
  }
);

projectTest(
  "an inherited noCheck cannot turn a deliberate type error into a project pass",
  async ({ root }) => {
    await write(
      root,
      "base.json",
      JSON.stringify({ compilerOptions: { noCheck: true } })
    );
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({ ...project, extends: "./base.json" })
    );
    await write(
      root,
      "lib/imported.ts",
      'export { default as data } from "../data.json";\nexport const bad: string = 42;\n'
    );
    const checked = await runCheck({ cwd: root, paths: [] }, deps);
    expect(checked.ok && checked.value.outcome).toBe("findings");
    expect(
      checked.ok &&
        checked.value.steps.flatMap((s) => s.findings.map((f) => f.rule))
    ).toEqual(["TS2322"]);
  }
);

projectTest(
  "read-only comparison overrides inherited trace and profiling outputs",
  async ({ root, files }) => {
    await write(
      root,
      "base.json",
      JSON.stringify({
        compilerOptions: {
          generateCpuProfile: "profile.cpuprofile",
          generateTrace: "traces",
          incremental: true,
        },
      })
    );
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({ ...project, extends: "./base.json" })
    );
    const before = await files();
    const compared = await runCompare(
      { cwd: root, paths: [], requireAdapters: ["bun-check"] },
      deps
    );
    expect(await Bun.file(path.join(root, "traces/trace.json")).exists()).toBe(
      false
    );
    expect(await files()).toEqual(before);
    expect(compared.ok && compared.value.adoption?.[0]?.status).toBe("covered");
  },
  ["bun", "git", "tsc"]
);
