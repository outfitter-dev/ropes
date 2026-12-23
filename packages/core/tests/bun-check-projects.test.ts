import { expect, test } from "bun:test";

import { runCheck } from "../src/commands/check.ts";
import { runExplain } from "../src/commands/explain.ts";
import { parseConfigTable } from "../src/config/parse.ts";
import type { Result } from "../src/contracts/result.ts";
import { renderHuman } from "../src/render/human.ts";
import { fixtureGit } from "./acceptance-repo.ts";
import {
  CORE,
  SHARED,
  STORE,
  clean,
  compiler,
  configFor,
  deps,
  missingOverride,
  projectsTest,
  write,
  wrongType,
} from "./bun-check-projects-fixture.ts";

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
    await write(
      root,
      "packages/extra/tsconfig.json",
      compiler(false, ["src/*.ts"])
    );
    const ran = await runCheck({ cwd: root, paths: [] }, deps);
    expect(ran.ok ? "unexpected success" : ran.error).toContain(
      "packages/extra/tsconfig.json"
    );
    expect(ran.ok ? "" : ran.error).toContain("typescript.projects");
  }
);

const parses = (typescript: Record<string, unknown>) =>
  parseConfigTable(
    { pilot: 0, typescript: { enabled: true, ...typescript } },
    { file: "ropes.toml", prefix: "" }
  ).ok;

test("typescript.unchecked needs projects and cannot repeat one", () => {
  expect(parses({ projects: [CORE], unchecked: [STORE] })).toBe(true);
  expect(parses({ unchecked: [STORE] })).toBe(false);
  expect(parses({ projects: [CORE], unchecked: [CORE] })).toBe(false);
  expect(parses({ projects: [CORE], unchecked: [STORE, STORE] })).toBe(false);
});

projectsTest(
  "a config listed as unchecked is left out on purpose",
  async (root) => {
    const extra = "packages/extra/tsconfig.json";
    await write(root, extra, compiler(false, ["src/*.ts"]));
    await write(
      root,
      "ropes.toml",
      configFor([CORE, STORE], `unchecked = ["${extra}"]\n`)
    );
    await fixtureGit(root, "add", "--all");
    const leftOut = await checked(root);
    expect(leftOut.outcome).toBe("clean");
    expect(leftOut.steps.some((step) => step.project === extra)).toBe(false);
    // A config Git ignores can still be left out on purpose.
    const ignored = "packages/extra/tsconfig.editor.json";
    await write(root, ignored, compiler(false, ["src/*.ts"]));
    await write(root, ".gitignore", "tsconfig.editor.json\n");
    await write(
      root,
      "ropes.toml",
      configFor([CORE, STORE], `unchecked = ["${extra}", "${ignored}"]\n`)
    );
    await fixtureGit(root, "add", "--all");
    const ignoredLeftOut = await checked(root);
    expect(ignoredLeftOut.outcome).toBe("clean");
    await write(
      root,
      "ropes.toml",
      configFor([CORE, STORE], 'unchecked = ["packages/gone/tsconfig.json"]\n')
    );
    const ran = await runCheck({ cwd: root, paths: [] }, deps);
    expect(ran.ok ? "unexpected success" : ran.error).toContain(
      "typescript.unchecked names packages/gone/tsconfig.json"
    );
  }
);

projectsTest(
  "a shared base config that lists no inputs need not be named",
  async (root) => {
    // A root config the packages extend, as in Trails, checks nothing itself.
    await write(root, "tsconfig.json", compiler(false, []));
    const unnamedBase = await checked(root);
    expect(unnamedBase.outcome).toBe("clean");
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({ files: ["shared/base.ts"], include: [] })
    );
    const listed = await runCheck({ cwd: root, paths: [] }, deps);
    expect(listed.ok ? "unexpected success" : listed.error).toContain(
      "Additional TypeScript config tsconfig.json is not checked"
    );
    // An empty `include` does not clear `files` handed down by `extends`.
    await write(
      root,
      "base.json",
      JSON.stringify({ files: ["shared/base.ts"] })
    );
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({ extends: "./base.json", include: [] })
    );
    const inherited = await runCheck({ cwd: root, paths: [] }, deps);
    expect(inherited.ok ? "unexpected success" : inherited.error).toContain(
      "Additional TypeScript config tsconfig.json is not checked"
    );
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
