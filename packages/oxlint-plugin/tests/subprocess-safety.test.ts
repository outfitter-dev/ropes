import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { localBin } from "../../../tests/local-bin.ts";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const OXLINT_BIN = localBin(REPO_ROOT, "oxlint");
const PLUGIN_PATH = path.join(
  REPO_ROOT,
  "packages/core/presets/oxlint-plugin.mjs"
);

const withOxlint = (name: string, body: () => Promise<void>): void => {
  if (OXLINT_BIN.available) {
    test(name, body);
  } else {
    test.skip(`${name} (${OXLINT_BIN.reason})`, body);
  }
};

const lintFiles = async (
  config: Record<string, unknown>,
  files: Readonly<Record<string, string>>
): Promise<{
  readonly diagnostics: readonly {
    readonly code: string;
    readonly filename: string;
    readonly message: string;
  }[];
  readonly exitCode: number;
}> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-subproc-"));
  try {
    await Bun.write(
      path.join(root, ".oxlintrc.json"),
      JSON.stringify({ jsPlugins: [PLUGIN_PATH], ...config }, null, 2)
    );
    await Promise.all(
      Object.entries(files).map(async ([rel, content]) => {
        const full = path.join(root, rel);
        await mkdir(path.dirname(full), { recursive: true });
        await Bun.write(full, content);
      })
    );
    const proc = Bun.spawn(
      [
        OXLINT_BIN.command,
        "-c",
        ".oxlintrc.json",
        "--format",
        "json",
        ...Object.keys(files),
      ],
      { cwd: root, stderr: "pipe", stdout: "pipe" }
    );
    const [stdout, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    const parsed: unknown = JSON.parse(stdout);
    const diagnostics =
      typeof parsed === "object" &&
      parsed !== null &&
      "diagnostics" in parsed &&
      Array.isArray(parsed.diagnostics)
        ? parsed.diagnostics
            .filter(
              (
                item
              ): item is { code: string; filename: string; message: string } =>
                typeof item === "object" &&
                item !== null &&
                "code" in item &&
                "filename" in item &&
                "message" in item
            )
            .map((item) => ({
              code: item.code,
              filename: item.filename,
              message: item.message,
            }))
        : [];
    return { diagnostics, exitCode };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

withOxlint(
  "subprocess-safety rules flag unsanitized git env, inline path containment, one-shot process-gone, and test tmpdir while passing valid patterns",
  async () => {
    const result = await lintFiles(
      {
        rules: {
          "ropes/no-inline-path-containment": [
            "error",
            { allowFiles: ["src/path.ts"] },
          ],
          "ropes/no-one-shot-process-gone": "error",
          "ropes/no-shared-tmpdir-in-tests": "error",
          "ropes/no-unsanitized-git-env": "error",
        },
      },
      {
        "src/bad-git.ts": [
          'const argv = ["git", "status"];',
          "Bun.spawn(argv, { cwd: '/tmp' });",
          'Bun.spawnSync(["git", "rev-parse", "HEAD"], { env: gitSafeEnv() });',
          'export const rx = /^git/.exec("git status");',
          "const safeOpts = { env: gitSafeEnv() };",
          'Bun.spawn(["git", "diff"], safeOpts);',
          "export function leakA() { const env = gitSafeEnv(); return env; }",
          'export function shadowed(env: Record<string, string>) { Bun.spawn(["git", "log"], { env }); }',
          "",
        ].join("\n"),
        "src/bad-path.ts": [
          'import { isAbsolute, relative, realpath } from "node:path";',
          "const rel = relative(base, target);",
          'export const escaped = rel.startsWith("..") || rel === ".." || isAbsolute(relative(a, b));',
          "const real = await realpath(target);",
          ["export const prefix = real.startsWith(`$", "{base}/`);"].join(""),
          "",
        ].join("\n"),
        "src/path.ts": [
          'import { relative } from "node:path";',
          'export const inside = (a: string, b: string) => !relative(a, b).startsWith("..");',
          "",
        ].join("\n"),
        "src/proc.test.ts": [
          'import { tmpdir } from "node:os";',
          "export const dir = tmpdir();",
          "expect(() => process.kill(1234, 0)).toThrow();",
          "const check = () => process.kill(1234, 0);",
          "expect(check).toThrow();",
          "await expectProcessGone(1234);",
          "",
        ].join("\n"),
      }
    );

    expect(result.exitCode).toBe(1);
    const codes = (file: string) =>
      result.diagnostics
        .filter((d) => d.filename.endsWith(file))
        .map((d) => d.code);

    expect(codes("src/bad-git.ts")).toEqual([
      "ropes(no-unsanitized-git-env)",
      "ropes(no-unsanitized-git-env)",
    ]);
    expect(codes("src/bad-path.ts").length).toBeGreaterThanOrEqual(4);
    expect(codes("src/path.ts")).toEqual([]);
    expect(codes("src/proc.test.ts")).toEqual([
      "ropes(no-shared-tmpdir-in-tests)",
      "ropes(no-one-shot-process-gone)",
      "ropes(no-one-shot-process-gone)",
    ]);
  }
);

withOxlint(
  "tmpdir follows the OS binding through loads and aliases, including inside a shadowing scope",
  async () => {
    const invalid = {
      "alias.test.ts":
        'import { tmpdir } from "node:os"; const temp = tmpdir; temp();',
      "await.test.ts": 'const os = await import("os"); os.tmpdir();',
      "binding.test.ts":
        'import * as os from "os"; const { tmpdir: dir } = os; dir();',
      "chain.test.ts":
        'const os = require("os"); const other = os; other.tmpdir();',
      "computed.test.ts":
        'import * as os from "os"; const dir = os["tmpdir"]; dir();',
      "default-binding.test.ts":
        'const { default: os } = await import("node:os"); os.tmpdir();',
      "default-member.test.ts":
        'const os = (await import("node:os")).default; os.tmpdir();',
      "default.test.ts":
        'import os from "os"; const { tmpdir = fallback } = os; tmpdir();',
      "direct.test.ts": 'require("node:os").tmpdir();',
      "dynamic.test.ts":
        'const { tmpdir: dir } = await import("node:os"); dir();',
      "equals.test.ts": 'import os = require("node:os"); os.tmpdir();',
      "named-default.test.ts":
        'import { default as os } from "os"; os.tmpdir();',
      "namespace.test.ts":
        'import * as ns from "os"; const os = ns["default"]; os.tmpdir();',
      "renamed.test.ts":
        'const { tmpdir: dir = fallback } = require("node:os"); dir();',
      "require.test.ts": 'const { tmpdir: dir } = require("node:os"); dir();',
      "scope.test.ts":
        'import * as os from "os"; const dir = os.tmpdir; function f(os) { dir(); }',
    };
    const result = await lintFiles(
      {
        categories: { correctness: "off" },
        rules: {
          "ropes/no-shared-tmpdir-in-tests": [
            "error",
            { allowFiles: ["allowed.test.ts"] },
          ],
        },
      },
      {
        ...invalid,
        "allowed.test.ts": invalid["direct.test.ts"],
        "cycle.test.ts": "const a = b; const b = a; a.tmpdir();",
        "double.test.ts": 'import os from "os"; os.default.tmpdir();',
        "foreign.test.ts":
          'const { default: os } = await import("other"); os.tmpdir();',
        "local.test.ts":
          'import { tmpdir } from "os"; { const tmpdir = () => ""; tmpdir(); }',
        "other-default.test.ts":
          'const { home: tmpdir = fallback } = require("os"); tmpdir();',
        "other.test.ts": 'const { tmpdir } = require("other"); tmpdir();',
        "param.test.ts": 'import os from "os"; function f(os) { os.tmpdir(); }',
        "production.ts": invalid["direct.test.ts"],
        "required.test.ts": 'require("node:os").default.tmpdir();',
        "shadow.test.ts":
          'function f(require) { require("node:os").tmpdir(); }',
      }
    );

    expect(result.exitCode).toBe(1);
    const flagged = result.diagnostics
      .filter((d) => d.code === "ropes(no-shared-tmpdir-in-tests)")
      .map((d) => path.basename(d.filename));
    expect(flagged.toSorted()).toEqual(Object.keys(invalid).toSorted());
  }
);

withOxlint(
  "tmpdir resolves long alias chains and stops at cycles without recursion",
  async () => {
    const length = 8192;
    const chain = Array.from(
      { length },
      (_, i) => `const a${i + 1} = a${i};`
    ).join("\n");
    const invoke = `${chain}\na${length}();`;
    const result = await lintFiles(
      {
        categories: { correctness: "off" },
        rules: { "ropes/no-shared-tmpdir-in-tests": "error" },
      },
      {
        "long.test.ts": `import { tmpdir as a0 } from "os";\n${invoke}`,
        "loop.test.ts": `const a0 = a${length};\n${invoke}`,
      }
    );
    expect(result.exitCode).toBe(1);
    expect(result.diagnostics.map((d) => path.basename(d.filename))).toEqual([
      "long.test.ts",
    ]);
  }
);

withOxlint(
  "no-unsanitized-git-env flags nested unknown spread overrides and handles shadowed spread bindings without recursing",
  async () => {
    const result = await lintFiles(
      {
        rules: {
          "ropes/no-unsanitized-git-env": "error",
        },
      },
      {
        "src/nested-spread.ts": [
          "declare const externalOptions: Record<string, unknown>;",
          "declare function gitSafeEnv(): Record<string, string>;",
          "const overrides = { ...externalOptions };",
          'Bun.spawn(["git", "status"], { env: gitSafeEnv(), ...overrides });',
        ].join("\n"),
        "src/shadowed-spread.ts": [
          "declare function gitSafeEnv(): Record<string, string>;",
          "const options = { env: gitSafeEnv() };",
          "const previous = { ...options };",
          "{",
          "  const options = { ...previous };",
          '  Bun.spawn(["git", "status"], options);',
          "}",
        ].join("\n"),
      }
    );
    const codes = (file: string) =>
      result.diagnostics
        .filter((item) => item.filename === file)
        .map((item) => item.code);

    expect(codes("src/nested-spread.ts")).toEqual([
      "ropes(no-unsanitized-git-env)",
    ]);
    expect(codes("src/shadowed-spread.ts")).toEqual([]);
  }
);
