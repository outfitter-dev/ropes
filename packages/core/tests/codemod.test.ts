import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { diffPair } from "../src/adapters/ast-grep/codemod-diff.ts";
import { createAstCodemodEngine } from "../src/adapters/ast-grep/codemod.ts";
import { runCodemod } from "../src/commands/codemod.ts";

const hasAstGrep = Bun.which("ast-grep") !== null;

const withAstGrep = (name: string, body: () => Promise<void>): void => {
  if (hasAstGrep) {
    test(name, body);
  } else {
    test.skip(`${name} (skipped: ast-grep is not on PATH)`, body);
  }
};

const initRepo = async (
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
): Promise<void> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-codemod-"));
  try {
    await Promise.all(
      Object.entries(files).map(async ([rel, content]) => {
        const full = path.join(root, rel);
        await mkdir(path.dirname(full), { recursive: true });
        await Bun.write(full, content);
      })
    );
    const git = (args: readonly string[]) =>
      Bun.spawnSync(["git", "-C", root, ...args], {
        env: {
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_AUTHOR_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          PATH: process.env.PATH,
        },
      });
    git(["init", "--quiet"]);
    git(["add", "."]);
    git(["commit", "--quiet", "-m", "init"]);
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const RULE_YAML = [
  "id: rename-old-call",
  "language: TypeScript",
  "rule:",
  "  pattern: oldCall($A)",
  "fix: newCall($A)",
  "message: Replace oldCall with newCall",
  "",
].join("\n");

test("codemod fails closed as incomplete when engine is missing", async () => {
  await initRepo(
    {
      ".ropes/codemods/rename.yml": RULE_YAML,
      "ropes.toml": "pilot = 0\n",
      "src/a.ts": "export const x = oldCall(1);\n",
    },
    async (root) => {
      const ran = await runCodemod(
        { cwd: root, mode: "audit", paths: [], ruleFile: "rename" },
        createAstCodemodEngine("definitely-not-ast-grep-bin")
      );
      expect(ran.ok).toBe(true);
      if (ran.ok) {
        expect(ran.value.outcome).toBe("incomplete");
        expect(ran.value.reason).toContain("not on PATH");
      }
    }
  );
});

withAstGrep(
  "codemod supports zero-mutation dry-run, idempotent apply, scope exclusions, and audit exit transitions",
  async () => {
    await initRepo(
      {
        ".ropes/codemods/rename.yml": RULE_YAML,
        "ignored/skip.ts": "export const s = oldCall(9);\n",
        "ropes.toml": 'pilot = 0\nexclude = ["ignored/**"]\n',
        "src/a.ts": "export const a = oldCall(1);\n",
        "src/b.ts": "export const b = oldCall(2);\n",
      },
      async (root) => {
        const engine = createAstCodemodEngine();

        const auditBefore = await runCodemod(
          { cwd: root, mode: "audit", paths: [], ruleFile: "rename" },
          engine
        );
        expect(auditBefore.ok).toBe(true);
        if (auditBefore.ok) {
          expect(auditBefore.value.outcome).toBe("findings");
          expect(auditBefore.value.matched).toBe(2);
        }

        const dry = await runCodemod(
          { cwd: root, mode: "dry-run", paths: [], ruleFile: "rename" },
          engine
        );
        expect(dry.ok).toBe(true);
        if (dry.ok) {
          expect(dry.value.outcome).toBe("clean");
          expect(dry.value.changed).toEqual(["src/a.ts", "src/b.ts"]);
          expect(dry.value.transformed).toBe(2);
          expect(dry.value.diff).toContain("-export const a = oldCall(1);");
          expect(dry.value.diff).toContain("+export const a = newCall(1);");
        }
        expect(await Bun.file(path.join(root, "src/a.ts")).text()).toContain(
          "oldCall(1)"
        );

        const applied = await runCodemod(
          { cwd: root, mode: "apply", paths: [], ruleFile: "rename" },
          engine
        );
        expect(applied.ok).toBe(true);
        if (applied.ok) {
          expect(applied.value.outcome).toBe("clean");
          expect(applied.value.changed).toEqual(["src/a.ts", "src/b.ts"]);
          expect(applied.value.transformed).toBe(2);
          expect(applied.value.remaining).toBe(0);
        }
        expect(
          await Bun.file(path.join(root, "ignored/skip.ts")).text()
        ).toContain("oldCall(9)");

        const secondApply = await runCodemod(
          { cwd: root, mode: "apply", paths: [], ruleFile: "rename" },
          engine
        );
        expect(secondApply.ok).toBe(true);
        if (secondApply.ok) {
          expect(secondApply.value.changed).toEqual([]);
          expect(secondApply.value.transformed).toBe(0);
        }

        const auditAfter = await runCodemod(
          { cwd: root, mode: "audit", paths: [], ruleFile: "rename" },
          engine
        );
        expect(auditAfter.ok).toBe(true);
        if (auditAfter.ok) {
          expect(auditAfter.value.outcome).toBe("clean");
          expect(auditAfter.value.remaining).toBe(0);
        }
      }
    );
  }
);

test("diffPair emits unified hunks with line coordinates and surrounding context", () => {
  const before = [
    "const a = 1;",
    "const b = 2;",
    "const c = 3;",
    "const target = oldCall(1);",
    "const d = 4;",
    "const e = 5;",
    "",
  ].join("\n");
  const after = [
    "const a = 1;",
    "const b = 2;",
    "const c = 3;",
    "const wrapped = prepare();",
    "const target = newCall(wrapped, 1);",
    "const d = 4;",
    "const e = 5;",
    "",
  ].join("\n");

  const diff = diffPair("src/sample.ts", before, after);
  expect(diff).toContain("--- a/src/sample.ts");
  expect(diff).toContain("+++ b/src/sample.ts");
  expect(diff).toContain("@@ -1,6 +1,7 @@");
  expect(diff).toContain(" const c = 3;");
  expect(diff).toContain("-const target = oldCall(1);");
  expect(diff).toContain("+const wrapped = prepare();");
  expect(diff).toContain("+const target = newCall(wrapped, 1);");
  expect(diff).toContain(" const d = 4;");
  expect(diff).not.toContain("-const d = 4;");
});
