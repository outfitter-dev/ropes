import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { otherProject } from "../src/adapters/bun-check/migrate/typescript-compiler/project.ts";
import { adaptersFor } from "../src/adapters/registry.ts";
import { runCheck } from "../src/commands/check.ts";
import { runCompare } from "../src/commands/compare.ts";
import { runExplain } from "../src/commands/explain.ts";
import { parseConfigTable } from "../src/config/parse.ts";
import type { Result } from "../src/contracts/result.ts";
import { renderHuman } from "../src/render/human.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";

const deps = { adapters: adaptersFor };
const CORE = "packages/core/tsconfig.json";
const STORE = "packages/store/tsconfig.json";
const SHARED = "shared/model.ts";

const configFor = (projects: readonly string[], extra = "") => `pilot = 0
[markdown]
enabled = false
preset = false
[toml]
enabled = false
[typescript]
enabled = true
projects = ${JSON.stringify(projects)}
${extra}`;

const compiler = (strictOverride: boolean, include: readonly string[]) =>
  JSON.stringify({
    compilerOptions: {
      noEmit: true,
      noImplicitOverride: strictOverride,
      strict: true,
      types: [],
    },
    include,
  });

const base = "export class Base {\n  run(): void {}\n}\n";
const clean =
  'import { Base } from "./base";\nexport class Model extends Base {\n  override run(): void {}\n}\n';
// Only a project with noImplicitOverride reports TS4114.
const missingOverride =
  'import { Base } from "./base";\nexport class Model extends Base {\n  run(): void {}\n}\n';
// Every project reports TS2322.
const wrongType = `${clean}export const count: number = "many";\n`;

const write = (root: string, name: string, text: string) =>
  Bun.write(path.join(root, name), text);

/**
 * Two independent compiler configs share one source. Core requires an
 * explicit override and Store does not, as in the Trails evidence for
 * ROPE-237.
 */
const projectsTest = (title: string, body: (root: string) => Promise<void>) => {
  const missing = ["bun", "git"].filter((tool) => Bun.which(tool) === null);
  test.skipIf(missing.length > 0)(
    missing.length === 0 ? title : `${title} (requires ${missing.join(", ")})`,
    async () => {
      await withFixture(async ({ main: { root } }) => {
        await Promise.all([
          write(root, ".gitignore", "node_modules/\n"),
          write(root, "ropes.toml", configFor([CORE, STORE])),
          write(root, "package.json", JSON.stringify({ private: true })),
          write(root, CORE, compiler(true, ["../../shared/*.ts", "src/*.ts"])),
          write(root, STORE, compiler(false, ["../../shared/*.ts"])),
          write(root, "shared/base.ts", base),
          write(root, SHARED, clean),
          write(root, "packages/core/src/core.ts", "export const core = 1;\n"),
        ]);
        await fixtureGit(root, "add", "--all");
        await body(root);
      });
    },
    30_000
  );
};

const checked = async (root: string): Promise<Result> => {
  const ran = await runCheck({ cwd: root, paths: [] }, deps);
  if (!ran.ok) {
    throw new Error(ran.error);
  }
  return ran.value;
};

const stepsAt = (result: Result, file: string) =>
  result.steps
    .filter((step) => step.adapter === "bun-check" && step.path === file)
    .map(({ findings, project, status }) => ({
      project,
      rules: findings.map((finding) => finding.rule),
      status,
    }))
    .toSorted((left, right) =>
      (left.project ?? "").localeCompare(right.project ?? "")
    );

test("a named variant config still finds its unnamed siblings", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-variant-"));
  try {
    const present = ["tsconfig.app.json", "tsconfig.test.json", "src/app.ts"];
    await Promise.all(present.map((file) => write(root, file, "{}")));
    const named = (...files: string[]) =>
      otherProject(root, "tsconfig.app.json", present, [], undefined, files);
    expect(await named("tsconfig.app.json")).toBe("tsconfig.test.json");
    expect(
      await named("tsconfig.app.json", "tsconfig.test.json")
    ).toBeUndefined();
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("typescript.projects names each config once", () => {
  const parsed = parseConfigTable(
    { pilot: 0, typescript: { enabled: true, projects: [CORE, CORE] } },
    { file: "ropes.toml", prefix: "" }
  );
  expect(parsed.ok).toBe(false);
});

projectsTest(
  "two named projects plan and report a shared source separately",
  async (root) => {
    const explained = await runExplain({ cwd: root, paths: [] }, deps, false);
    if (!explained.ok) {
      throw new Error(explained.error);
    }
    const batches = explained.value.plan.batches
      .filter((batch) => batch.adapter === "bun-check")
      .map((batch) => ({ paths: batch.paths, project: batch.project }));
    expect(batches).toEqual([
      {
        paths: ["packages/core/src/core.ts", "shared/base.ts", SHARED],
        project: CORE,
      },
      { paths: ["shared/base.ts", SHARED], project: STORE },
    ]);
    const passed = await checked(root);
    expect(passed.outcome).toBe("clean");
    expect(stepsAt(passed, SHARED)).toEqual([
      { project: CORE, rules: [], status: "passed" },
      { project: STORE, rules: [], status: "passed" },
    ]);
  }
);

projectsTest(
  "a pass in one project cannot mask a finding in another",
  async (root) => {
    await write(root, SHARED, missingOverride);
    const override = await checked(root);
    expect(override.outcome).toBe("findings");
    expect(stepsAt(override, SHARED)).toEqual([
      { project: CORE, rules: ["TS4114"], status: "findings" },
      { project: STORE, rules: [], status: "passed" },
    ]);
    const shown = renderHuman(override);
    expect(shown).toContain(`TS4114`);
    expect(shown).toContain(`[bun-check (${CORE})]`);
    expect(shown).not.toContain(`(${STORE})`);
    await write(root, SHARED, wrongType);
    const both = await checked(root);
    expect(stepsAt(both, SHARED)).toEqual([
      { project: CORE, rules: ["TS2322"], status: "findings" },
      { project: STORE, rules: ["TS2322"], status: "findings" },
    ]);
    await write(root, SHARED, clean);
    const restored = await checked(root);
    expect(restored.outcome).toBe("clean");
  }
);

projectsTest(
  "a project that cannot be listed stops the run, whatever the others do",
  async (root) => {
    await write(root, STORE, "{ not json");
    const ran = await runCheck({ cwd: root, paths: [] }, deps);
    expect(ran.ok ? "unexpected success" : ran.error).toContain(STORE);
  }
);

projectsTest(
  "an unnamed config beside the named ones is still refused",
  async (root) => {
    await write(root, "packages/extra/tsconfig.json", compiler(false, []));
    const ran = await runCheck({ cwd: root, paths: [] }, deps);
    expect(ran.ok ? "unexpected success" : ran.error).toContain(
      "packages/extra/tsconfig.json"
    );
    expect(ran.ok ? "" : ran.error).toContain("typescript.projects");
  }
);

projectsTest(
  "a required input must belong to at least one named project",
  async (root) => {
    await write(
      root,
      "ropes.toml",
      configFor(
        [CORE, STORE],
        'required_inputs = ["packages/core/src/core.ts"]\n'
      )
    );
    const required = await checked(root);
    expect(required.outcome).toBe("clean");
    await write(
      root,
      "ropes.toml",
      configFor([CORE, STORE], 'required_inputs = ["shared/absent.ts"]\n')
    );
    const ran = await runCheck({ cwd: root, paths: [] }, deps);
    expect(ran.ok ? "unexpected success" : ran.error).toContain(
      "shared/absent.ts is missing from every project"
    );
  }
);

projectsTest(
  "compare refuses several projects rather than merge them into one row",
  async (root) => {
    const compared = await runCompare({ cwd: root, paths: [] }, deps);
    expect(compared.ok ? "unexpected success" : compared.error).toContain(
      "one project per adapter"
    );
  }
);

projectsTest(
  "compare runs the native compiler on the named project, not the root",
  async (root) => {
    await fixtureGit(root, "rm", "--quiet", "-f", STORE);
    await write(root, "ropes.toml", configFor([CORE]));
    const record = path.join(root, "tsc-args.txt");
    const fake = path.join(root, "node_modules/.bin/tsc");
    await write(
      root,
      "node_modules/.bin/tsc",
      `#!/bin/sh\necho "$@" >> '${record}'\n`
    );
    await Bun.$`chmod +x ${fake}`;
    await runCompare({ cwd: root, paths: [] }, deps);
    // Coverage lists files only; the diagnostic run is the one with --listFiles.
    const recorded = await Bun.file(record).text();
    const runs = recorded
      .split("\n")
      .filter((line) => line.endsWith("--listFiles"));
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((line) => line.startsWith(`-p ${CORE} --noEmit`))).toBe(
      true
    );
  }
);
