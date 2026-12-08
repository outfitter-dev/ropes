import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const OXLINT_BIN = path.join(REPO_ROOT, "node_modules/.bin/oxlint");
const PLUGIN_PATH = path.join(
  REPO_ROOT,
  "packages/core/presets/oxlint-plugin.mjs"
);

const hasOxlint = await Bun.file(OXLINT_BIN).exists();

const withOxlint = (name: string, body: () => Promise<void>): void => {
  if (hasOxlint) {
    test(name, body);
  } else {
    test.skip(`${name} (skipped: pinned oxlint is not installed)`, body);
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
        OXLINT_BIN,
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
