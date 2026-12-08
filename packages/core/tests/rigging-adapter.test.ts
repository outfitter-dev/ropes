import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { check, exitCodeOf, explain } from "../src/index.ts";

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

const makeRepo = async (
  files: Record<string, string>,
  withRigging = true
): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-rigging-adapter-"));
  if (withRigging) {
    await mkdir(path.join(root, "node_modules/@ropes"), { recursive: true });
    await symlink(
      path.join(WORKSPACE_ROOT, "packages/rigging"),
      path.join(root, "node_modules/@ropes/rigging"),
      "dir"
    );
    await Bun.write(path.join(root, ".gitignore"), "node_modules/\n");
  }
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

test("rigging core adapter inspects only planned inputs, reports advisory-only Tenet 1 & 4 findings, and discloses partial scope", async () => {
  const root = await makeRepo({
    "ropes.toml": `pilot = 0
include = ["src/**/*.ts", "tests/**/*.ts"]
exclude = ["src/excluded.ts"]

[rigging]
enabled = true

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
      "// oxlint-disable-next-line eslint(no-console) -- cli stdout output!",
      'console.log("b");',
      "",
    ].join("\n"),
    "src/b.ts": [
      "// oxlint-disable-next-line eslint(no-console) -- CLI stdout output",
      'console.log("c");',
      "",
    ].join("\n"),
    "src/excluded.ts":
      "// oxlint-disable-next-line eslint(no-console)\nconsole.log('excluded');\n",
    "tests/style.test.ts": [
      'import { expect, test } from "bun:test";',
      'test("source check", async () => {',
      '  const text = await Bun.file("src/a.ts").text();',
      '  expect(text).toContain("console");',
      "});",
      "",
    ].join("\n"),
  });
  try {
    const explained = await explain({ cwd: root, paths: [] });
    expect(explained.ok).toBe(true);
    if (explained.ok) {
      const batch = explained.value.plan.batches.find(
        (b) => b.adapter === "rigging"
      );
      expect(batch?.unit).toBe("workspace");
      expect(batch?.paths).not.toContain("src/excluded.ts");
    }

    // Advisory-only Tenet 1 & Tenet 4 cluster findings do NOT block (exit 0)
    const full = await check({ cwd: root, paths: [] });
    expect(full.ok).toBe(true);
    if (!full.ok) {
      return;
    }
    expect(full.value.outcome).toBe("clean");
    expect(exitCodeOf(full.value)).toBe(0);
    const findings = full.value.steps.flatMap((step) => step.findings);
    expect(findings.some((f) => f.path === "src/excluded.ts")).toBe(false);
    expect(findings.some((f) => f.rule === "source-text-test")).toBe(true);
    expect(
      findings.some((f) => f.rule === "recurring-suppression-reason")
    ).toBe(true);
    for (const finding of findings) {
      expect(finding.enforcement?.level).toBe("advisory");
    }

    // Partial explicit path selection discloses partial clustering scope
    const partial = await check({ cwd: root, paths: ["src/a.ts"] });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.value.notices?.join("\n")).toContain(
        "suppression-reason clustering ran over partial scope"
      );
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("rejects blocking or dated enforcement for advisory-only rigging rules (direct and wildcard)", async () => {
  const cases = [
    '"rigging/source-text-test" = "blocking"',
    '"rigging/source-text-test" = "2026-12-31"',
    '"rigging/recurring-suppression-reason" = "blocking"',
    '"rigging/*" = "blocking"',
    '"rigging/*" = "2026-12-31"',
  ];
  await Promise.all(
    cases.map(async (line) => {
      const root = await makeRepo({
        "ropes.toml": `pilot = 0
include = ["src/**/*.ts"]

[rigging]
enabled = true

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false

[rules.enforcement]
${line}
`,
        "src/a.ts": "export const a = 1;\n",
      });
      try {
        const checked = await check({ cwd: root, paths: [] });
        expect(checked.ok).toBe(false);
        if (!checked.ok) {
          expect(checked.error).toContain("advisory-only");
        }
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    })
  );
});

test("requesting --rigging when @ropes/rigging is unavailable exits incomplete (code 2)", async () => {
  const root = await makeRepo(
    {
      "ropes.toml": `pilot = 0
include = ["src/**/*.ts"]

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false
`,
      "src/a.ts": "export const a = 1;\n",
    },
    false
  );
  try {
    const checked = await check({ cwd: root, paths: [], rigging: true });
    expect(checked.ok).toBe(true);
    if (checked.ok) {
      expect(checked.value.outcome).toBe("incomplete");
      expect(exitCodeOf(checked.value)).toBe(2);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
