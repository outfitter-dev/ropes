import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { check, doctor } from "../src/index.ts";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const WORKSPACE_NODE_MODULES = path.join(WORKSPACE_ROOT, "node_modules");
const OXLINT_BIN = path.join(WORKSPACE_NODE_MODULES, ".bin/oxlint");
const hasOxlint = await Bun.file(OXLINT_BIN).exists();
const withOxlint = (name: string, body: () => Promise<void>) => {
  test(name, async () => {
    if (!hasOxlint) {
      console.warn(
        `skipped: oxlint is not installed at ${OXLINT_BIN}, so "${name}" did not run`
      );
      return;
    }
    await body();
  });
};

const makeScratch = async (files: Record<string, string>): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-oxlint-plugin-"));
  await symlink(WORKSPACE_NODE_MODULES, path.join(root, "node_modules"), "dir");
  await Bun.write(path.join(root, ".gitignore"), "node_modules/\n");
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const full = path.join(root, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await Bun.write(full, content);
    })
  );
  const git = async (...args: string[]) => {
    const proc = Bun.spawn(["git", "-C", root, ...args], {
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
  await git("init", "-b", "main");
  await git("add", ".");
  await git("commit", "-m", "initial");
  return root;
};

withOxlint(
  "doctor --fix writes prebuilt oxlint-plugin.mjs and pinned oxlint executes native and custom boundary rules",
  async () => {
    const root = await makeScratch({
      "oxlint.config.ts": `import { defineConfig } from "oxlint";\n\nimport preset from "./.ropes/generated/oxlint.ts";\n\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`,
      "package.json": JSON.stringify(
        {
          devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
          name: "boundary-fixture",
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

[[tools.oxlint.overrides]]
files = ["src/contracts/**/*.ts"]

[tools.oxlint.overrides.rules]
"no-restricted-imports" = ["error", { paths = ["node:fs", "node:util"] }]
"no-restricted-globals" = ["error", "Bun"]

[[tools.oxlint.overrides]]
files = ["src/**/*.ts"]

[tools.oxlint.overrides.rules]
"ropes/layer-boundaries" = [
  "error",
  { root = "src", layers = { contracts = ["contracts"], render = ["contracts", "render"] }, isolated = [{ dir = "adapters", allowFrom = ["adapters/registry.ts"] }] },
]
"ropes/no-deep-relative-imports" = ["error", { maxParentDepth = 1 }]
`,
      "src/adapters/alpha/internal.ts": "export const alpha = 1;\n",
      "src/adapters/registry.ts":
        'import { alpha } from "./alpha/internal.ts";\n\nexport const all = [alpha];\n',
      "src/contracts/good.ts":
        "export interface Good {\n  readonly id: string;\n}\n",
      "src/render/good.ts":
        'import type { Good } from "../contracts/good.ts";\n\nexport const show = (item: Good) => item.id;\n',
    });
    try {
      const repaired = await doctor({ cwd: root, fix: true, paths: [] });
      expect(repaired.ok).toBe(true);
      expect(
        await Bun.file(
          path.join(root, ".ropes/generated/oxlint-plugin.mjs")
        ).exists()
      ).toBe(true);
      const generated = await Bun.file(
        path.join(root, ".ropes/generated/oxlint.ts")
      ).text();
      expect(generated).toContain("oxlint-plugin.mjs");
      expect(generated).toContain("jsPlugins: [ropesPlugin]");

      // Clean baseline passes through rope check
      const clean = await check({ cwd: root, paths: [] });
      expect(clean.ok).toBe(true);
      if (clean.ok) {
        expect(clean.value.outcome).toBe("clean");
      }

      // Add deliberate violations: native I/O ban + custom layer direction + isolated folder + re-export + dynamic import
      await Bun.write(
        path.join(root, "src/contracts/bad-io.ts"),
        'import fs from "node:fs";\nexport const read = () => [fs, Bun.version];\n'
      );
      await Bun.write(
        path.join(root, "src/contracts/bad-layer.ts"),
        'export { show } from "../render/good.ts";\n'
      );
      await Bun.write(
        path.join(root, "src/render/bad-isolated.ts"),
        'export const load = () => import("../adapters/alpha/internal.ts");\n'
      );

      const flagged = await check({ cwd: root, paths: [] });
      expect(flagged.ok).toBe(true);
      if (!flagged.ok) {
        return;
      }
      expect(flagged.value.outcome).toBe("findings");
      const findings = flagged.value.steps.flatMap((step) => step.findings);
      const rules = new Set(findings.map((finding) => finding.rule));
      expect(rules.has("eslint(no-restricted-imports)")).toBe(true);
      expect(rules.has("eslint(no-restricted-globals)")).toBe(true);
      expect(rules.has("ropes(layer-boundaries)")).toBe(true);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);

withOxlint(
  "repos without ropes/* rules do not write oxlint-plugin.mjs",
  async () => {
    const root = await makeScratch({
      "oxlint.config.ts": `import { defineConfig } from "oxlint";\nimport preset from "./.ropes/generated/oxlint.ts";\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`,
      "package.json": JSON.stringify(
        {
          devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
          name: "plain-fixture",
          private: true,
        },
        null,
        2
      ),
      "ropes.toml": `pilot = 0

[lint]
enabled = true
preset = true

[format]
enabled = false

[markdown]
enabled = false
`,
    });
    try {
      const repaired = await doctor({ cwd: root, fix: true, paths: [] });
      expect(repaired.ok).toBe(true);
      expect(
        await Bun.file(
          path.join(root, ".ropes/generated/oxlint-plugin.mjs")
        ).exists()
      ).toBe(false);
      const generated = await Bun.file(
        path.join(root, ".ropes/generated/oxlint.ts")
      ).text();
      expect(generated).not.toContain("jsPlugins");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);
