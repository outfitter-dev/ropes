import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { knipAdapter } from "../src/adapters/knip/adapter.ts";
import { parseKnipOutput } from "../src/adapters/knip/output.ts";
import { check, exitCodeOf, explain, fix } from "../src/index.ts";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const WORKSPACE_NODE_MODULES = path.join(WORKSPACE_ROOT, "node_modules");
const KNIP_BIN = path.join(WORKSPACE_NODE_MODULES, ".bin/knip");
const hasKnip = await Bun.file(KNIP_BIN).exists();
const withKnip = (name: string, body: () => Promise<void>) => {
  test(name, async () => {
    if (!hasKnip) {
      console.warn(
        `skipped: knip is not installed at ${KNIP_BIN}, so "${name}" did not run`
      );
      return;
    }
    await body();
  });
};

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
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} failed`);
  }
};

const makeRepo = async (
  files: Record<string, string>,
  linkNodeModules = true
): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-knip-"));
  if (linkNodeModules) {
    await symlink(
      WORKSPACE_NODE_MODULES,
      path.join(root, "node_modules"),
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

test("parseKnipOutput handles clean reports, findings, and malformed output", () => {
  expect(parseKnipOutput('{"issues":[]}', "knip")).toEqual({
    findings: [],
    ok: true,
  });
  const badJson = parseKnipOutput("not json", "knip");
  expect(badJson.ok).toBe(false);
  const badSchema = parseKnipOutput('{"wrong":true}', "knip");
  expect(badSchema.ok).toBe(false);
  const empty = parseKnipOutput("   ", "knip");
  expect(empty.ok).toBe(false);
  const nestedDups = parseKnipOutput(
    JSON.stringify({
      issues: [
        {
          duplicates: [
            [
              { col: 14, line: 3, name: "value" },
              { col: 14, line: 4, name: "alias" },
            ],
          ],
          file: "src/dup.ts",
          nsExports: [{ col: 1, line: 10, name: "NsVal" }],
          nsTypes: [{ col: 1, line: 12, name: "NsType" }],
        },
      ],
    }),
    "knip"
  );
  expect(nestedDups.ok).toBe(true);
  if (nestedDups.ok) {
    expect(nestedDups.findings.map((f) => [f.rule, f.message])).toEqual([
      ["unused-ns-export", "Unused namespace export: NsVal"],
      ["unused-ns-type", "Unused namespace type: NsType"],
      ["duplicate-export", "Duplicate export: value, alias"],
    ]);
  }
});

test("knipAdapter returns incomplete (exit 2) when binary is missing", async () => {
  const adapter = knipAdapter({ command: "knip-missing-binary-xyz" });
  expect(adapter.descriptor.unit).toBe("workspace");
  expect(adapter.descriptor.diffScope).toBe("program");
  expect(adapter.descriptor.writes).toBe(false);
  const probe = await adapter.probe();
  expect(probe.available).toBe(false);
  const outcomes = await adapter.check({
    migrate: false,
    package: ".",
    paths: ["src/index.ts"],
    root: process.cwd(),
  });
  expect(outcomes).toHaveLength(1);
  expect(outcomes[0]?.status).toBe("incomplete");
});

withKnip(
  "pinned knip runs clean, respects authored knip.json, reports findings, and fix is non-deleting",
  async () => {
    const root = await makeRepo({
      "knip.json": JSON.stringify({ entry: ["src/custom-entry.ts"] }, null, 2),
      "package.json": JSON.stringify(
        {
          dependencies: { "unused-dep-pkg": "1.0.0" },
          name: "knip-fixture",
          private: true,
        },
        null,
        2
      ),
      "ropes.toml": `pilot = 0
include = ["src/**/*.ts", "package.json"]

[deadcode]
enabled = true

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false
`,
      "src/custom-entry.ts":
        'import { used } from "./lib.ts";\nexport const out = used;\n',
      "src/lib.ts":
        "export const used = 1;\nexport const unusedExport = 2;\nexport type UnusedType = string;\n",
      "src/orphan.ts": "export const dead = 3;\n",
    });
    try {
      const explained = await explain({ cwd: root, paths: [] });
      expect(explained.ok).toBe(true);
      if (explained.ok) {
        const batch = explained.value.plan.batches.find(
          (b) => b.adapter === "knip"
        );
        expect(batch?.unit).toBe("workspace");
        expect(batch?.writes).toBe(false);
      }

      const checked = await check({ cwd: root, paths: [] });
      expect(checked.ok).toBe(true);
      if (!checked.ok) {
        return;
      }
      expect(checked.value.outcome).toBe("findings");
      expect(exitCodeOf(checked.value)).toBe(1);
      const findings = checked.value.steps.flatMap((step) => step.findings);
      expect(
        findings.some(
          (f) => f.path === "package.json" && f.rule === "unused-dependency"
        )
      ).toBe(true);
      expect(
        findings.some(
          (f) => f.path === "src/orphan.ts" && f.rule === "unused-file"
        )
      ).toBe(true);
      expect(
        findings.some(
          (f) => f.path === "src/lib.ts" && f.rule === "unused-export"
        )
      ).toBe(true);
      // Authored knip.json entry point is NOT flagged as unused
      expect(findings.some((f) => f.path === "src/custom-entry.ts")).toBe(
        false
      );

      // rope fix never deletes files or dependencies
      const fixed = await fix({ cwd: root, paths: [] });
      expect(fixed.ok).toBe(true);
      if (fixed.ok) {
        expect(fixed.value.changed).toEqual([]);
      }
      expect(await Bun.file(path.join(root, "src/orphan.ts")).exists()).toBe(
        true
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);

withKnip(
  "unplanned-file notes, advisory enforcement, baseline, --changes expansion, and invalid config",
  async () => {
    const root = await makeRepo({
      "package.json": JSON.stringify(
        {
          dependencies: { "unused-dep-pkg": "1.0.0" },
          main: "src/index.ts",
          name: "knip-partial-fixture",
          private: true,
        },
        null,
        2
      ),
      "ropes.toml": `pilot = 0
include = ["src/**/*.ts"]

[deadcode]
enabled = true

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false

[rules.enforcement]
"knip/*" = "advisory"
`,
      "src/index.ts":
        'import { used } from "./lib.ts";\nexport const a = used;\n',
      "src/lib.ts": "export const used = 1;\nexport const extra = 2;\n",
    });
    try {
      // 1. package.json is outside `include`, so its unused dep becomes an explicit named note (never crashing answers.ts),
      //    and `knip/* = "advisory"` keeps exit code 0 while reporting findings!
      const advisory = await check({ cwd: root, paths: [] });
      expect(advisory.ok).toBe(true);
      if (advisory.ok) {
        expect(advisory.value.outcome).toBe("clean");
        expect(exitCodeOf(advisory.value)).toBe(0);
        const reasons = advisory.value.steps
          .map((step) => step.reason ?? "")
          .join("\n");
        expect(reasons).toContain("files outside Ropes' include");
        expect(reasons).toContain("package.json");
      }

      // 2. Under --changes, editing src/index.ts expands knip to workspace scope and catches unused export in unchanged src/lib.ts
      await Bun.write(
        path.join(root, "src/index.ts"),
        "export const a = 42;\n"
      );
      const partial = await check({
        changes: "uncommitted",
        cwd: root,
        paths: [],
      });
      expect(partial.ok).toBe(true);
      if (partial.ok) {
        expect(partial.value.plan.selection.kind).toBe("changes");
        if (partial.value.plan.selection.kind === "changes") {
          expect(partial.value.plan.selection.expandedAdapters).toContain(
            "knip"
          );
        }
        const libFindings = partial.value.steps.flatMap((step) =>
          step.path === "src/lib.ts" ? step.findings : []
        );
        expect(libFindings.some((f) => f.rule === "unused-file")).toBe(true);
      }

      // 3. Staged baseline suppresses recorded knip finding when blocking
      await Bun.write(
        path.join(root, "ropes.toml"),
        `pilot = 0
include = ["src/**/*.ts"]

[deadcode]
enabled = true

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
preset = false
`
      );
      await Bun.write(
        path.join(root, "src/index.ts"),
        'import { used } from "./lib.ts";\nexport const a = used;\n'
      );
      await mkdir(path.join(root, ".ropes"), { recursive: true });
      await Bun.write(
        path.join(root, ".ropes/baseline.json"),
        JSON.stringify(
          {
            entries: { "src/lib.ts": { "knip/unused-export": 1 } },
            version: 0,
          },
          null,
          2
        )
      );
      const baselined = await check({ cwd: root, paths: [] });
      expect(baselined.ok).toBe(true);
      if (baselined.ok) {
        expect(baselined.value.outcome).toBe("clean");
        expect(baselined.value.baseline?.held).toBe(1);
      }

      // 4. Invalid knip.json yields incomplete (exit code 2)
      await Bun.write(path.join(root, "knip.json"), "{ invalid json");
      const badCfg = await check({ cwd: root, paths: [] });
      expect(badCfg.ok).toBe(true);
      if (badCfg.ok) {
        expect(badCfg.value.outcome).toBe("incomplete");
        expect(exitCodeOf(badCfg.value)).toBe(2);
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);
