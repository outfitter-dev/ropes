import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const OXLINT_BIN = path.join(WORKSPACE_ROOT, "node_modules/.bin/oxlint");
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
const PREBUILT_PLUGIN = path.join(
  WORKSPACE_ROOT,
  "packages/core/presets/oxlint-plugin.mjs"
);

interface Diagnostic {
  readonly code: string;
  readonly filename: string;
  readonly message: string;
}

const runWithPlugin = async (
  rules: Record<string, unknown>,
  files: Record<string, string>
): Promise<readonly Diagnostic[]> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ropes-plugin-rule-"));
  try {
    await Bun.write(
      path.join(dir, "oxlint.config.json"),
      JSON.stringify({
        jsPlugins: [PREBUILT_PLUGIN],
        rules,
      })
    );
    const paths = Object.keys(files);
    await Promise.all(
      Object.entries(files).map(async ([rel, content]) => {
        const full = path.join(dir, rel);
        await mkdir(path.dirname(full), { recursive: true });
        await Bun.write(full, content);
      })
    );
    const proc = Bun.spawn(
      [OXLINT_BIN, "--config", "oxlint.config.json", "--format=json", ...paths],
      { cwd: dir, stderr: "pipe", stdout: "pipe" }
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0 && code !== 1) {
      throw new Error(`oxlint exited ${code}: ${stderr}\n${stdout}`);
    }
    const parsed: unknown = JSON.parse(stdout);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("diagnostics" in parsed) ||
      !Array.isArray(parsed.diagnostics)
    ) {
      return [];
    }
    return parsed.diagnostics.filter(
      (entry: unknown): entry is Diagnostic =>
        typeof entry === "object" &&
        entry !== null &&
        "code" in entry &&
        typeof entry.code === "string" &&
        "filename" in entry &&
        typeof entry.filename === "string" &&
        "message" in entry &&
        typeof entry.message === "string"
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

const LAYER_CONFIG = {
  isolated: [{ allowFrom: ["adapters/registry.ts"], dir: "adapters" }],
  layers: {
    adapters: ["adapters", "contracts"],
    commands: ["adapters", "commands", "contracts", "policy", "render"],
    contracts: ["contracts"],
    policy: ["adapters", "contracts", "policy"],
    render: ["contracts", "render"],
  },
  root: "packages/core/src",
};

withOxlint(
  "prebuilt oxlint-plugin.mjs loads cleanly under pinned oxlint and catches layer-boundaries across all import forms",
  async () => {
    const diagnostics = await runWithPlugin(
      { "ropes/layer-boundaries": ["error", LAYER_CONFIG] },
      {
        "packages/core/src/adapters/alpha/bad-cross-engine.ts":
          'import { helper } from "../beta/helper.ts";\nexport const x = helper;\n',
        "packages/core/src/adapters/alpha/valid-sibling.ts":
          'import { helper } from "./helper.ts";\nexport const a = helper;\n',
        "packages/core/src/adapters/registry.ts":
          'import { alpha } from "./alpha/adapter.ts";\nexport const list = [alpha];\n',
        "packages/core/src/commands/bad-isolated.ts":
          'import { run } from "../adapters/alpha/run.ts";\nexport const r = run;\n',
        "packages/core/src/contracts/bad-reexport-named.ts":
          'export { renderHuman } from "../render/human.ts";\n',
        "packages/core/src/contracts/bad-reexport-star.ts":
          'export * from "../render/human.ts";\n',
        "packages/core/src/contracts/bad-type.ts":
          'import type { Plan } from "../policy/resolve.ts";\nexport type P = Plan;\n',
        "packages/core/src/contracts/valid-pkg.ts":
          'import { z } from "zod";\nexport { foo } from "./bar.ts";\nexport const s = z;\n',
        "packages/core/src/policy/bad-dynamic.ts":
          'export const load = () => import("../commands/prepare.ts");\n',
        "packages/core/src/render/bad-static.ts":
          'import { runCheck } from "../commands/check.ts";\nexport const fn = runCheck;\n',
        "packages/core/src/render/valid.ts":
          'import type { Result } from "../contracts/result.ts";\nexport type Out = Result;\n',
      }
    );
    const flagged = diagnostics
      .filter((d) => d.code === "ropes(layer-boundaries)")
      .map((d) => d.filename)
      .toSorted();
    expect(flagged).toEqual([
      "packages/core/src/adapters/alpha/bad-cross-engine.ts",
      "packages/core/src/commands/bad-isolated.ts",
      "packages/core/src/contracts/bad-reexport-named.ts",
      "packages/core/src/contracts/bad-reexport-star.ts",
      "packages/core/src/contracts/bad-type.ts",
      "packages/core/src/policy/bad-dynamic.ts",
      "packages/core/src/render/bad-static.ts",
    ]);
    for (const diag of diagnostics) {
      expect(diag.message.length).toBeGreaterThan(30);
    }
  }
);

withOxlint(
  "prebuilt oxlint-plugin.mjs catches deep relative imports and package-root escapes",
  async () => {
    const diagnostics = await runWithPlugin(
      {
        "ropes/no-deep-relative-imports": [
          "error",
          { maxParentDepth: 2, packageRoot: "packages/core" },
        ],
      },
      {
        "packages/core/src/a/b/c/bad-deep.ts":
          'import { util } from "../../../shared/util.ts";\nexport const u = util;\n',
        "packages/core/src/a/b/c/bad-reexport.ts":
          'export { something } from "../../../other.ts";\n',
        "packages/core/src/adapters/alpha/good.ts":
          'import { x } from "../../contracts/plan.ts";\nexport const ok = x;\n',
        "packages/core/src/bad-dynamic-escape.ts":
          'export const load = () => import("../../cli/src/cli.ts");\n',
        "packages/core/src/bad-escape.ts":
          'import type { CliOpts } from "../../cli/src/args.ts";\nexport type C = CliOpts;\n',
        "packages/core/src/good-pkg.ts":
          'import { z } from "zod";\nexport const s = z;\n',
      }
    );
    const flagged = diagnostics
      .filter((d) => d.code === "ropes(no-deep-relative-imports)")
      .map((d) => d.filename)
      .toSorted();
    expect(flagged).toEqual([
      "packages/core/src/a/b/c/bad-deep.ts",
      "packages/core/src/a/b/c/bad-reexport.ts",
      "packages/core/src/bad-dynamic-escape.ts",
      "packages/core/src/bad-escape.ts",
    ]);
  }
);

withOxlint(
  "plugin normalizes dot prefixes, catches directory entries, TSImportType, and unnormalized deep paths",
  async () => {
    const diagnostics = await runWithPlugin(
      {
        "ropes/layer-boundaries": [
          "error",
          {
            ...LAYER_CONFIG,
            isolated: [
              { allowFrom: ["./adapters/registry.ts"], dir: "./adapters" },
            ],
            root: "./packages/core/src",
          },
        ],
        "ropes/no-deep-relative-imports": [
          "error",
          { maxParentDepth: 2, packageRoot: "." },
        ],
      },
      {
        "packages/core/src/a/b/c/sneaky-deep.ts":
          'import { x } from "./sub/../../../../other.ts";\nexport const v = x;\n',
        "packages/core/src/commands/bad-dir-isolated.ts":
          'import { run } from "../adapters/alpha";\nexport const r = run;\n',
        "packages/core/src/contracts/bad-inline-type.ts":
          'export type View = import("../render/human.ts").HumanRenderOptions;\n',
        "packages/core/src/contracts/bad-layer-dir.ts":
          'import { r } from "../render";\nexport const x = r;\n',
        "src/escape-root.ts":
          'import { s } from "../../outside.ts";\nexport const o = s;\n',
      }
    );
    expect(
      diagnostics
        .filter((d) => d.code === "ropes(layer-boundaries)")
        .map((d) => d.filename)
        .toSorted()
    ).toEqual([
      "packages/core/src/commands/bad-dir-isolated.ts",
      "packages/core/src/contracts/bad-inline-type.ts",
      "packages/core/src/contracts/bad-layer-dir.ts",
    ]);
    expect(
      diagnostics
        .filter((d) => d.code === "ropes(no-deep-relative-imports)")
        .map((d) => d.filename)
        .toSorted()
    ).toEqual(["packages/core/src/a/b/c/sneaky-deep.ts", "src/escape-root.ts"]);
  }
);
withOxlint(
  "prebuilt oxlint-plugin.mjs catches nested barrel re-exports while permitting package entrypoints",
  async () => {
    const diagnostics = await runWithPlugin(
      {
        "ropes/no-nested-barrel": [
          "error",
          { allow: ["./packages/core/src/render/index.ts"] },
        ],
      },
      {
        "packages/core/src/index.ts": 'export * from "./api.ts";\n',
        "packages/core/src/nested/index.ts":
          'export { helper } from "./helper.ts";\n',
        "packages/core/src/render/index.ts": 'export * from "./human.ts";\n',
        "packages/core/src/sub/deep/index.ts": 'export * from "./leaf.ts";\n',
        "packages/core/src/sub/indirect/index.ts":
          'import { parse } from "./parse.ts";\nexport { parse };\n',
        "src/index.ts": 'export { main } from "./main.ts";\n',
        "src/utils/index.ts": "const direct = 1;\nexport { direct };\n",
      }
    );
    const flagged = diagnostics
      .filter((d) => d.code === "ropes(no-nested-barrel)")
      .map((d) => d.filename)
      .toSorted();
    expect(flagged).toEqual([
      "packages/core/src/nested/index.ts",
      "packages/core/src/sub/deep/index.ts",
      "packages/core/src/sub/indirect/index.ts",
    ]);
  }
);
