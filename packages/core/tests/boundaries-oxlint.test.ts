import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { z } from "zod";

import { localBin } from "../../../tests/local-bin.ts";
import { exec } from "../src/adapters/exec.ts";

const OxlintOutputSchema = z.object({
  diagnostics: z.array(
    z.object({
      code: z.string(),
      filename: z.string(),
    })
  ),
});

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const OXLINT_BIN = localBin(REPO_ROOT, "oxlint");
const REPO_CONFIG = "./.ropes/generated/oxlint.ts";

interface ViolationCase {
  readonly code: string;
  readonly expectedRule: string;
  readonly file: string;
  readonly label: string;
}

const CASES: readonly ViolationCase[] = [
  {
    code: 'import { runCheck } from "../commands/check.ts";\nexport const x = runCheck;\n',
    expectedRule: "ropes(layer-boundaries)",
    file: "packages/core/src/contracts/__probe_layer.ts",
    label: "layer direction violation (contracts -> commands)",
  },
  {
    code: 'import { parseArgs } from "node:util";\nexport const x = parseArgs;\n',
    expectedRule: "eslint(no-restricted-imports)",
    file: "packages/core/src/commands/__probe_util.ts",
    label: "node:util in core",
  },
  {
    code: 'import { readFile } from "node:fs/promises";\nexport const x = readFile;\n',
    expectedRule: "eslint(no-restricted-imports)",
    file: "packages/core/src/render/__probe_io.ts",
    label: "I/O import in pure render layer",
  },
  {
    code: 'export const y = Bun.file("a.txt");\n',
    expectedRule: "eslint(no-restricted-globals)",
    file: "packages/core/src/render/__probe_bun_global.ts",
    label: "Bun global in pure render layer",
  },
  {
    code: 'import { run } from "@ropes/cli";\nexport const x = run;\n',
    expectedRule: "eslint(no-restricted-imports)",
    file: "packages/core/src/commands/__probe_cli_dep.ts",
    label: "core importing @ropes/cli",
  },
  {
    code: 'import pkg from "@ropes/cli/package.json";\nexport const x = pkg;\n',
    expectedRule: "eslint(no-restricted-imports)",
    file: "packages/core/src/commands/__probe_cli_subpath.ts",
    label: "core importing @ropes/cli subpath",
  },
  {
    code: 'import { taploAdapter } from "../adapters/taplo/adapter.ts";\nexport const x = taploAdapter;\n',
    expectedRule: "ropes(layer-boundaries)",
    file: "packages/core/src/commands/__probe_concrete.ts",
    label: "non-adapter importing a concrete adapter folder",
  },
  {
    code: 'import { taploAdapter } from "../taplo/adapter.ts";\nexport const x = taploAdapter;\n',
    expectedRule: "ropes(layer-boundaries)",
    file: "packages/core/src/adapters/rumdl/__probe_sibling.ts",
    label: "sibling engine folder import outside registry",
  },
  {
    code: 'import cli from "../../../../cli/src/cli.ts";\nexport const x = cli;\n',
    expectedRule: "ropes(no-deep-relative-imports)",
    file: "packages/core/src/commands/__probe_escape.ts",
    label: "relative import escaping packages/core",
  },
  {
    code: 'import core from "../../core/src/index.ts";\nexport const x = core;\n',
    expectedRule: "ropes(no-deep-relative-imports)",
    file: "packages/cli/src/__probe_cli_escape.ts",
    label: "relative import escaping packages/cli",
  },
];

const boundaryTest = OXLINT_BIN.available ? test : test.skip;

boundaryTest(
  `executed oxlint boundary config catches every retired import-boundary violation${OXLINT_BIN.available ? "" : ` (${OXLINT_BIN.reason})`}`,
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ropes-boundary-proof-"));
    try {
      await symlink(
        path.join(REPO_ROOT, "node_modules"),
        path.join(dir, "node_modules")
      );
      await symlink(path.join(REPO_ROOT, ".ropes"), path.join(dir, ".ropes"));
      await Bun.write(
        path.join(dir, "oxlint.config.ts"),
        `import { defineConfig } from "oxlint";\nimport preset from ${JSON.stringify(REPO_CONFIG)};\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`
      );
      await Promise.all(
        CASES.map(async (item) => {
          const dest = path.join(dir, item.file);
          await mkdir(path.dirname(dest), { recursive: true });
          await Bun.write(dest, item.code);
        })
      );
      const ran = await exec(
        [
          OXLINT_BIN.command,
          "--config",
          "oxlint.config.ts",
          "--format",
          "json",
          ...CASES.map((item) => item.file),
        ],
        dir
      );
      expect(ran.exitCode).toBe(1);
      expect(ran.stdout.trimStart().startsWith("{"), ran.stdout).toBe(true);
      const parsed = OxlintOutputSchema.parse(JSON.parse(ran.stdout));
      for (const item of CASES) {
        const hit = parsed.diagnostics.some(
          (diag) =>
            diag.filename.replaceAll("\\", "/").endsWith(item.file) &&
            diag.code === item.expectedRule
        );
        expect(hit, `expected ${item.expectedRule} for ${item.label}`).toBe(
          true
        );
      }
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  }
);
