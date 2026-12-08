import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { expandOxlintProfiles } from "../src/adapters/oxlint/profiles.ts";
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

test("expandOxlintProfiles rejects unknown, prototype-named, and malformed inputs fail-closed", () => {
  expect(expandOxlintProfiles({ profiles: ["toString"] }).ok).toBe(false);
  expect(expandOxlintProfiles({ profiles: ["constructor"] }).ok).toBe(false);
  expect(expandOxlintProfiles({ profiles: ["unknown"] }).ok).toBe(false);
  expect(
    expandOxlintProfiles({ profiles: ["ts-libraries"], rules: "bad" }).ok
  ).toBe(false);
  expect(
    expandOxlintProfiles({ plugins: "bad", profiles: ["ts-libraries"] }).ok
  ).toBe(false);
  const overridden = expandOxlintProfiles({
    profiles: ["ts-libraries"],
    rules: { "no-console": "off" },
  });
  expect(overridden.ok).toBe(true);
  if (overridden.ok) {
    const rules = overridden.table?.rules;
    const noConsole =
      typeof rules === "object" && rules !== null && "no-console" in rules
        ? rules["no-console"]
        : undefined;
    expect(noConsole).toBe("off");
  }
});

const makeRepo = async (files: Record<string, string>): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-ts-libs-"));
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
    if ((await proc.exited) !== 0) {
      throw new Error(`git ${args.join(" ")} failed`);
    }
  };
  await git("init", "-b", "main");
  await git("add", ".");
  await git("commit", "-m", "initial");
  return root;
};

withOxlint(
  "ts-libraries profile executes native rules and no-nested-barrel through both plain oxlint and rope check",
  async () => {
    const root = await makeRepo({
      "oxlint.config.ts": `import { defineConfig } from "oxlint";\n\nimport preset from "./.ropes/generated/oxlint.ts";\n\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`,
      "package.json": JSON.stringify(
        {
          devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
          name: "ts-lib-fixture",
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
preset = false

[tools.oxlint]
profiles = ["ts-libraries"]
`,
      "src/index.ts": 'export { greet } from "./lib.ts";\n',
      "src/lib.ts":
        'export const greet = (name: string): string => ["hi", name].join(" ");\n',
    });
    try {
      const repaired = await doctor({ cwd: root, fix: true, paths: [] });
      expect(repaired.ok).toBe(true);
      const generated = await Bun.file(
        path.join(root, ".ropes/generated/oxlint.ts")
      ).text();
      expect(generated).toContain('"no-console": "error"');
      expect(generated).toContain('"node/no-process-env": "error"');
      expect(generated).toContain('"unicorn/no-process-exit": "error"');
      expect(generated).toContain('"ropes/no-nested-barrel": "error"');
      expect(generated).not.toContain("profiles:");

      // Clean library passes both rope check and plain oxlint
      const clean = await check({ cwd: root, paths: [] });
      expect(clean.ok).toBe(true);
      if (clean.ok) {
        expect(clean.value.outcome).toBe("clean");
      }

      // Add invalid library code covering all 4 rules
      await Bun.write(
        path.join(root, "src/bad-hygiene.ts"),
        [
          "export const bad = (): string => {",
          '  console.log("debug");',
          "  const val = process.env.SECRET ?? '';",
          "  if (val === '') {",
          "    process.exit(1);",
          "  }",
          "  return val;",
          "};",
          "",
        ].join("\n")
      );
      await Bun.write(
        path.join(root, "src/sub/index.ts"),
        'export { greet } from "../lib.ts";\n'
      );

      const flagged = await check({ cwd: root, paths: [] });
      expect(flagged.ok).toBe(true);
      if (!flagged.ok) {
        return;
      }
      expect(flagged.value.outcome).toBe("findings");
      const rules = new Set(
        flagged.value.steps.flatMap((step) => step.findings.map((f) => f.rule))
      );
      expect(rules.has("eslint(no-console)")).toBe(true);
      expect(rules.has("node(no-process-env)")).toBe(true);
      expect(rules.has("unicorn(no-process-exit)")).toBe(true);
      expect(rules.has("ropes(no-nested-barrel)")).toBe(true);

      // Plain oxlint agrees on the exact same violations
      const plain = Bun.spawn(
        [
          OXLINT_BIN,
          "--format",
          "json",
          "src/bad-hygiene.ts",
          "src/sub/index.ts",
        ],
        { cwd: root, stderr: "pipe", stdout: "pipe" }
      );
      const [stdout, exitCode] = await Promise.all([
        new Response(plain.stdout).text(),
        plain.exited,
      ]);
      expect(exitCode).toBe(1);
      expect(stdout).toContain("no-console");
      expect(stdout).toContain("no-process-env");
      expect(stdout).toContain("no-process-exit");
      expect(stdout).toContain("ropes(no-nested-barrel)");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);
