import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { countEffectiveLines } from "../src/commands/line-count.ts";
import { check, doctor, explain, parsePlan } from "../src/index.ts";
import { renderPlanJson } from "../src/render/json.ts";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const WORKSPACE_NODE_MODULES = path.join(WORKSPACE_ROOT, "node_modules");

const linesOf = (count: number): string =>
  `${Array.from({ length: count }, (_, idx) => `export const v${idx} = ${idx};`).join("\n")}\n`;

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
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
};

const makeRepo = async (files: Record<string, string>): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-max-lines-"));
  await symlink(WORKSPACE_NODE_MODULES, path.join(root, "node_modules"), "dir");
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

test("countEffectiveLines respects skipBlankLines and skipComments accurately", () => {
  const sample = [
    "// top comment",
    "",
    "/* block",
    "   comment */",
    'export const url = "https://example.com//not-a-comment";',
    "export const count = 1; // inline comment still counts as code",
    "   ",
    "/* inline */ export const after = 2;",
    "",
  ].join("\n");
  expect(
    countEffectiveLines(sample, { skipBlankLines: false, skipComments: false })
  ).toBe(8);
  expect(
    countEffectiveLines(sample, { skipBlankLines: true, skipComments: false })
  ).toBe(6);
  expect(
    countEffectiveLines(sample, { skipBlankLines: true, skipComments: true })
  ).toBe(3);
});

test("ratchets per-file max-lines ceilings 800 -> 700 -> 750, flags new/copied files, and explains provenance", async () => {
  const root = await makeRepo({
    ".ropes/baseline.json": `${JSON.stringify(
      {
        ceilings: {
          "max-lines": {
            "src/big.ts": 800,
          },
          version: 1,
        },
        entries: {},
        version: 0,
      },
      null,
      2
    )}\n`,
    "oxlint.config.ts": `import { defineConfig } from "oxlint";\n\nimport preset from "./.ropes/generated/oxlint.ts";\n\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`,
    "package.json": JSON.stringify(
      {
        devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
        name: "max-lines-fixture",
        private: true,
      },
      null,
      2
    ),
    "ropes.toml": `pilot = 0
include = ["src/**/*.ts"]

[lint]
enabled = true
preset = true

[format]
enabled = false

[markdown]
enabled = false

[tools.oxlint.rules]
"max-lines" = ["error", { max = 200 }]
`,
    "src/big.ts": linesOf(800),
    "src/small.ts": linesOf(20),
  });
  try {
    // 1. doctor --fix projects per-file 800 ceiling into .ropes/generated/oxlint.ts
    const initDoctor = await doctor({ cwd: root, fix: true, paths: [] });
    expect(initDoctor.ok).toBe(true);
    const generated800 = await Bun.file(
      path.join(root, ".ropes/generated/oxlint.ts")
    ).text();
    expect(generated800).toContain("src/big.ts");
    expect(generated800).toContain("max: 800");

    // 2. explain --json reports flat threshold, ceiling, and provenance
    const explained = await explain({ cwd: root, paths: [] });
    expect(explained.ok).toBe(true);
    if (explained.ok) {
      const parsed = parsePlan(
        JSON.parse(renderPlanJson(explained.value.plan))
      );
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value.maxLines).toEqual({
          ceilings: [
            {
              limit: 800,
              path: "src/big.ts",
              source: {
                file: ".ropes/baseline.json",
                key: "ceilings.max-lines.src/big.ts",
                kind: "file",
              },
            },
          ],
          max: 200,
          skipBlankLines: false,
          skipComments: false,
          source: {
            file: "ropes.toml",
            key: "tools.oxlint.rules.max-lines",
            kind: "file",
          },
        });
      }
    }

    // 3. Clean at 800 lines
    const at800 = await check({ cwd: root, paths: [] });
    expect(at800.ok).toBe(true);
    if (at800.ok) {
      expect(at800.value.outcome).toBe("clean");
    }

    // 4. Shrink 800 -> 700, doctor --fix lowers baseline AND re-projects oxlint.ts to 700
    await Bun.write(path.join(root, "src/big.ts"), linesOf(700));
    const shrunkDoctor = await doctor({ cwd: root, fix: true, paths: [] });
    expect(shrunkDoctor.ok).toBe(true);
    const baselineAfter = await Bun.file(
      path.join(root, ".ropes/baseline.json")
    ).text();
    expect(baselineAfter).toContain('"src/big.ts": 700');
    const generated700 = await Bun.file(
      path.join(root, ".ropes/generated/oxlint.ts")
    ).text();
    expect(generated700).toContain("max: 700");
    expect(generated700).not.toContain("max: 800");

    // 5. Grow 700 -> 750: check catches growth past lowered ceiling with seam guidance
    await Bun.write(path.join(root, "src/big.ts"), linesOf(750));
    const grown = await check({ cwd: root, paths: [] });
    expect(grown.ok).toBe(true);
    if (grown.ok) {
      expect(grown.value.outcome).toBe("findings");
      const findings = grown.value.steps.flatMap((step) => step.findings);
      const maxFinding = findings.find(
        (finding) =>
          finding.path === "src/big.ts" && finding.rule === "eslint(max-lines)"
      );
      expect(maxFinding).toBeDefined();
      expect(maxFinding?.message).toContain("existing seam");
    }

    // 6. Restore big.ts to 700, add new oversized file & copied file -> both held to flat 200
    await Bun.write(path.join(root, "src/big.ts"), linesOf(700));
    await Bun.write(path.join(root, "src/new-oversized.ts"), linesOf(250));
    await Bun.write(path.join(root, "src/big-copy.ts"), linesOf(300));
    const newAndCopy = await check({ cwd: root, paths: [] });
    expect(newAndCopy.ok).toBe(true);
    if (newAndCopy.ok) {
      expect(newAndCopy.value.outcome).toBe("findings");
      const paths = new Set(
        newAndCopy.value.steps
          .flatMap((step) => step.findings)
          .filter((finding) => finding.rule === "eslint(max-lines)")
          .map((finding) => finding.path)
      );
      expect(paths.has("src/new-oversized.ts")).toBe(true);
      expect(paths.has("src/big-copy.ts")).toBe(true);
      expect(paths.has("src/big.ts")).toBe(false);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("sparse-checkout held files keep their ceilings and blank/comment options work end-to-end", async () => {
  const withBlanksAndComments = [
    ...Array.from({ length: 150 }, () => "// comment line"),
    ...Array.from({ length: 150 }, () => ""),
    ...Array.from(
      { length: 180 },
      (_, idx) => `export const c${idx} = ${idx};`
    ),
    "",
  ].join("\n");
  const root = await makeRepo({
    ".ropes/baseline.json": `${JSON.stringify(
      {
        ceilings: {
          "max-lines": {
            "src/sparse.ts": 450,
          },
          version: 1,
        },
        entries: {},
        version: 0,
      },
      null,
      2
    )}\n`,
    "oxlint.config.ts": `import { defineConfig } from "oxlint";\n\nimport preset from "./.ropes/generated/oxlint.ts";\n\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`,
    "package.json": JSON.stringify(
      {
        devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
        name: "sparse-max-lines-fixture",
        private: true,
      },
      null,
      2
    ),
    "ropes.toml": `pilot = 0
include = ["src/**/*.ts"]

[lint]
enabled = true
preset = true

[format]
enabled = false

[markdown]
enabled = false

[tools.oxlint.rules]
"max-lines" = ["error", { max = 200, skipBlankLines = true, skipComments = true }]
`,
    "src/commented.ts": withBlanksAndComments,
    "src/sparse.ts": linesOf(450),
  });
  try {
    // Mark src/sparse.ts as skip-worktree (sparse checkout) and remove from worktree
    await runGit(root, "update-index", "--skip-worktree", "src/sparse.ts");
    await rm(path.join(root, "src/sparse.ts"));

    const repaired = await doctor({ cwd: root, fix: true, paths: [] });
    expect(repaired.ok).toBe(true);

    // Sparse file ceiling must NOT be dropped
    const baseline = await Bun.file(
      path.join(root, ".ropes/baseline.json")
    ).text();
    expect(baseline).toContain('"src/sparse.ts": 450');

    // src/commented.ts has 480 raw lines but 180 effective lines -> clean under max=200 + skipBlankLines + skipComments!
    const checked = await check({ cwd: root, paths: [] });
    expect(checked.ok).toBe(true);
    if (checked.ok) {
      expect(checked.value.outcome).toBe("clean");
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
