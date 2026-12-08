import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { applyRiggingPolicy } from "../src/adapters/rigging-inspect/acknowledgments.ts";
import { check, exitCodeOf } from "../src/index.ts";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");

const runGit = async (cwd: string, ...args: string[]) => {
  const proc = Bun.spawn(["git", "-C", cwd, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_AUTHOR_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
    },
    stderr: "pipe",
    stdout: "pipe",
  });
  if ((await proc.exited) !== 0) {
    throw new Error(`git ${args.join(" ")} failed`);
  }
};

const makeRepo = async (files: Record<string, string>): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-rigging-teeth-"));
  await mkdir(path.join(root, "node_modules/@ropes"), { recursive: true });
  await symlink(
    path.join(WORKSPACE_ROOT, "packages/rigging"),
    path.join(root, "node_modules/@ropes/rigging"),
    "dir"
  );
  await Bun.write(path.join(root, ".gitignore"), "node_modules/\n");
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const full = path.join(root, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await Bun.write(full, content);
    })
  );
  await runGit(root, "init", "-b", "main");
  await runGit(root, "add", ".");
  await runGit(root, "commit", "-m", "initial");
  return root;
};

const SOURCE_TEXT_TEST = [
  'import { expect, test } from "bun:test";',
  'test("stylesheet contract", async () => {',
  '  const text = await Bun.file("src/theme.css").text();',
  '  expect(text).toContain("--tone-surface");',
  "});",
  "",
].join("\n");

test("escalate_unacknowledged blocks unacknowledged findings, passes acknowledged ones, and flags stale acknowledgments", async () => {
  const root = await makeRepo({
    "ropes.toml": `pilot = 0
include = ["src/**/*.ts", "tests/**/*.ts"]

[rigging]
enabled = true
clustering_threshold = 2
escalate_unacknowledged = true

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false
`,
    "src/a.ts": [
      "// oxlint-disable-next-line eslint(no-console) -- CLI stdout output",
      'console.log("a");',
      "// oxlint-disable-next-line eslint(no-console) -- CLI stdout output",
      'console.log("b");',
      "",
    ].join("\n"),
    "tests/theme.test.ts": SOURCE_TEXT_TEST,
  });
  try {
    // 1. Unacknowledged findings block when escalate_unacknowledged = true
    const blocked = await check({ cwd: root, paths: [] });
    expect(blocked.ok).toBe(true);
    if (!blocked.ok) {
      return;
    }
    expect(exitCodeOf(blocked.value)).toBe(1);
    const rules = blocked.value.steps.flatMap((step) =>
      step.findings.map((finding) => finding.rule)
    );
    expect(rules).toContain("source-text-test");
    expect(rules).toContain("recurring-suppression-reason");

    // 2. Adding reviewed acknowledgments passes cleanly
    await Bun.write(
      path.join(root, "ropes.toml"),
      `pilot = 0
include = ["src/**/*.ts", "tests/**/*.ts"]

[rigging]
enabled = true
clustering_threshold = 2
escalate_unacknowledged = true

[[rigging.acknowledgments]]
rule = "source-text-test"
path = "tests/theme.test.ts"
rationale = "Verifies shipped CSS tokens in public stylesheet."

[[rigging.acknowledgments]]
rule = "recurring-suppression-reason"
path = "src/a.ts"
reason = "CLI stdout output"
rationale = "Tracked CLI stdout logging until logger migration lands."

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false
`
    );
    const acknowledged = await check({ cwd: root, paths: [] });
    expect(acknowledged.ok).toBe(true);
    if (!acknowledged.ok) {
      return;
    }
    expect(exitCodeOf(acknowledged.value)).toBe(0);
    expect(
      acknowledged.value.steps.flatMap((step) => step.findings)
    ).toHaveLength(0);

    // 3. Removing the underlying finding makes the acknowledgment stale (blocking)
    await Bun.write(
      path.join(root, "tests/theme.test.ts"),
      'import { expect, test } from "bun:test";\ntest("behavior", () => { expect(1).toBe(1); });\n'
    );
    const stale = await check({ cwd: root, paths: [] });
    expect(stale.ok).toBe(true);
    if (!stale.ok) {
      return;
    }
    expect(exitCodeOf(stale.value)).toBe(1);
    const staleFindings = stale.value.steps.flatMap((step) => step.findings);
    expect(staleFindings.map((f) => f.rule)).toEqual(["stale-acknowledgment"]);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("applyRiggingPolicy judges cluster staleness from partialScope rather than config-file presence", async () => {
  const settings = {
    acknowledgments: [
      {
        path: "src/a.ts",
        rationale: "Reviewed sequential cluster",
        rule: "recurring-suppression-reason" as const,
      },
    ],
    enabled: true,
  };
  const partialWithConfig = await applyRiggingPolicy(
    process.cwd(),
    [],
    ["rope.toml", "src/a.ts"],
    settings,
    true
  );
  expect(partialWithConfig.get("src/a.ts")).toEqual([]);

  const fullWithoutConfig = await applyRiggingPolicy(
    process.cwd(),
    [],
    ["src/a.ts"],
    settings,
    false
  );
  expect(
    fullWithoutConfig.get("src/a.ts")?.map((finding) => finding.rule)
  ).toEqual(["stale-acknowledgment"]);
});
