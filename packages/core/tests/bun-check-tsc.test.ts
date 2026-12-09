import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bunCheckAdapter } from "../src/adapters/bun-check/adapter.ts";
import { missingCodegenReason } from "../src/adapters/bun-check/codegen.ts";
import {
  parseTscDiagnostics,
  replacedTscRules,
  replacesTsc,
} from "../src/adapters/bun-check/migrate/typescript-compiler/index.ts";

test("missingCodegenReason flags absent Next.js types with exact pre-step command and never writes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-codegen-"));
  try {
    await Bun.write(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { typegen: "next typegen" } })
    );
    await Bun.write(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        include: [
          "src/**/*.ts",
          ".next/types/**/*.ts",
          ".next/dev/types/**/*.ts",
        ],
      })
    );
    await mkdir(path.join(root, "src"), { recursive: true });
    await Bun.write(path.join(root, "src/a.ts"), "export const x = 1;\n");

    const reason = await missingCodegenReason(root, "tsconfig.json");
    expect(reason).toContain(".next/types");
    expect(reason).toContain("bun run typegen");
    expect(await Bun.file(path.join(root, ".next/types")).exists()).toBe(false);

    const outcomes = await bunCheckAdapter({
      configFile: "tsconfig.json",
    }).check({
      package: ".",
      paths: ["src/a.ts"],
      root,
    });
    expect(outcomes[0]?.status).toBe("incomplete");
    expect(outcomes[0]?.reason).toContain("bun run typegen");

    await mkdir(path.join(root, ".next/types"), { recursive: true });
    expect(await missingCodegenReason(root, "tsconfig.json")).toBeNull();
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("replacesTsc and replacedTscRules compare diagnostics and inspect multi-project configs read-only", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-tsc-cmp-"));
  try {
    await Bun.write(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { strict: true },
        include: ["src/**/*.ts"],
      })
    );
    await Bun.write(
      path.join(root, "tsconfig.refs.json"),
      JSON.stringify({
        compilerOptions: { composite: true, strict: true },
        references: [{ path: "./packages/core" }],
      })
    );
    await Bun.write(path.join(root, "tsconfig.refs.tests.json"), "{}\n");
    const fakeTsc = path.join(root, "fake-tsc.sh");
    await Bun.write(
      fakeTsc,
      [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then echo "Version 5.9.3"; exit 0; fi',
        'echo "src/bad.ts(3,7): error TS2322: Type string is not assignable to type number."',
        'echo "src/bad.ts"',
        'echo "src/clean.ts"',
        "exit 2",
        "",
      ].join("\n")
    );
    await chmod(fakeTsc, 0o755);

    const parsed = parseTscDiagnostics(
      [
        "src/bad.ts(3,7): error TS2322: Type string is not assignable to type number.",
        "app/(group)/page.tsx(12,5): error TS2345: Argument of type number is not assignable.",
      ].join("\n"),
      root
    );
    expect(parsed).toEqual([
      { line: 3, path: "src/bad.ts", rule: "TS2322" },
      { line: 12, path: "app/(group)/page.tsx", rule: "TS2345" },
    ]);

    const ran = await replacesTsc("tsconfig.json", fakeTsc)(
      root,
      ["src/bad.ts", "src/clean.ts"],
      new Set()
    );
    expect(ran?.ok).toBe(true);
    if (ran?.ok === true) {
      expect(ran.findings).toEqual([
        { line: 3, path: "src/bad.ts", rule: "TS2322" },
      ]);
    }

    const uncovered = await replacesTsc("tsconfig.json", fakeTsc)(
      root,
      ["src/bad.ts", "packages/a/index.ts"],
      new Set()
    );
    expect(uncovered?.ok).toBe(false);
    if (uncovered?.ok === false) {
      expect(uncovered.reason).toContain("packages/a/index.ts");
    }

    const refusedRefs = await replacesTsc("tsconfig.refs.json", fakeTsc)(
      root,
      ["src/bad.ts"],
      new Set()
    );
    expect(refusedRefs?.ok).toBe(false);

    const rules = await replacedTscRules("tsconfig.refs.json", fakeTsc)(
      root,
      new Set()
    );
    expect(rules?.ok).toBe(true);
    if (rules?.ok === true) {
      expect(rules.notes.join("\n")).toContain("project reference");
      expect(rules.notes.join("\n")).toContain("tsconfig.refs.tests.json");
      expect(rules.differences).toContainEqual({
        kind: "option",
        option: "composite",
        replaced: true,
        ropes: false,
        rule: "compilerOptions",
      });
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
