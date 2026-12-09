import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { whichLocal } from "../src/adapters/local.ts";
import { parseStaticModuleConfig } from "../src/adapters/module-literal.ts";
import {
  GENERATED_PATH as OXFMT_GENERATED,
  PRESET_PATH as OXFMT_PRESET,
  ROOT_PATH as OXFMT_ROOT,
} from "../src/adapters/oxfmt/preset.ts";
import {
  GENERATED_PATH as OXLINT_GENERATED,
  PRESET_PATH as OXLINT_PRESET,
  ROOT_PATH as OXLINT_ROOT,
} from "../src/adapters/oxlint/preset.ts";
import { adaptersFor } from "../src/adapters/registry.ts";
import { createCommands } from "../src/commands/registry.ts";
import { DoctorReportSchema } from "../src/contracts/doctor.ts";
import { parsePlan } from "../src/contracts/parse.ts";
import { RelocateReportSchema } from "../src/contracts/relocate.ts";
import { fixtureGit } from "./acceptance-repo.ts";

const WORKSPACE_MODULES = fileURLToPath(
  new URL("../../../node_modules", import.meta.url)
);

const commands = createCommands({ adapters: adaptersFor });

const withRepo = async (
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
): Promise<void> => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-mod-gen-"))
  );
  try {
    await symlink(WORKSPACE_MODULES, path.join(root, "node_modules"), "dir");
    await Bun.write(path.join(root, ".gitignore"), "node_modules/\n");
    await Promise.all(
      Object.entries(files).map(([name, text]) =>
        Bun.write(path.join(root, name), text)
      )
    );
    await fixtureGit(root, "init", "--quiet");
    await fixtureGit(root, "add", ".");
    await fixtureGit(root, "commit", "--quiet", "--message", "init");
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("[tools.oxlint] and [tools.oxfmt] project generated configs with LayerSchema provenance", async () => {
  await withRepo(
    {
      "ropes.toml": [
        "pilot = 0",
        'include = ["**/*.ts"]',
        "[markdown]",
        "enabled = false",
        "preset = false",
        "[toml]",
        "enabled = false",
        "[lint]",
        "enabled = true",
        "preset = true",
        "[format]",
        "enabled = true",
        "preset = true",
        "[tools.oxlint.rules]",
        '"no-console" = "error"',
        "[tools.oxfmt]",
        "semi = false",
        "",
      ].join("\n"),
      "src/app.ts": 'console.log("hi");\n',
    },
    async (root) => {
      const explained = await commands.explain?.({
        cwd: root,
        json: true,
        paths: [],
      });
      const plan = parsePlan(JSON.parse(explained?.output ?? "null"));
      expect(plan.ok).toBe(true);
      if (plan.ok) {
        const layerOf = (file: string) =>
          plan.value.paths.find((entry) => entry.path === file)?.layer;
        expect(layerOf(OXLINT_PRESET)).toBe("preset");
        expect(layerOf(OXLINT_GENERATED)).toBe("generated");
        expect(layerOf(OXLINT_ROOT)).toBe("root");
        expect(layerOf(OXFMT_PRESET)).toBe("preset");
        expect(layerOf(OXFMT_GENERATED)).toBe("generated");
        expect(layerOf(OXFMT_ROOT)).toBe("root");
      }

      const first = await commands.doctor?.({
        cwd: root,
        fix: true,
        json: true,
        paths: [],
      });
      expect(first?.exitCode).toBe(0);
      const report = DoctorReportSchema.parse(
        JSON.parse(first?.output ?? "null")
      );
      expect(report.changed).toContain(OXLINT_GENERATED);
      expect(report.changed).toContain(OXFMT_GENERATED);
      expect(report.changed).toContain(OXLINT_ROOT);
      expect(report.changed).toContain(OXFMT_ROOT);

      const generatedLint = await Bun.file(
        path.join(root, OXLINT_GENERATED)
      ).text();
      expect(generatedLint).toContain(
        'import preset from "./presets/oxlint.ts";'
      );
      expect(generatedLint).toContain('"no-console": "error"');

      const generatedFmt = await Bun.file(
        path.join(root, OXFMT_GENERATED)
      ).text();
      expect(generatedFmt).toContain(
        'import preset from "./presets/oxfmt.ts";'
      );
      expect(generatedFmt).toContain("semi: false");

      // Idempotent doctor --fix.
      const second = await commands.doctor?.({
        cwd: root,
        fix: true,
        json: true,
        paths: [],
      });
      expect(second?.exitCode).toBe(0);
      expect(
        DoctorReportSchema.parse(JSON.parse(second?.output ?? "null")).changed
      ).toEqual([]);

      // Native standalone oxlint loads the generated config directly without rope.
      const oxlintBin = whichLocal("oxlint");
      if (oxlintBin !== null) {
        const nativeLint = Bun.spawn(
          [oxlintBin, "--format", "json", "src/app.ts"],
          { cwd: root, stderr: "pipe", stdout: "pipe" }
        );
        const [stdout, code] = await Promise.all([
          new Response(nativeLint.stdout).text(),
          nativeLint.exited,
        ]);
        expect(code).toBe(1);
        expect(stdout).toContain("no-console");
      }
      // Native standalone oxfmt loads the generated config directly without rope.
      const oxfmtBin = whichLocal("oxfmt");
      if (oxfmtBin !== null) {
        const nativeFmt = Bun.spawn([oxfmtBin, "--check", "src/app.ts"], {
          cwd: root,
          stderr: "pipe",
          stdout: "pipe",
        });
        expect(await nativeFmt.exited).toBe(1);
      }
    }
  );
});

test("preset adopt and eject relocate static TS settings and refuse non-literal TS without writes", async () => {
  await withRepo(
    {
      "ropes.toml": [
        "pilot = 0",
        "[markdown]",
        "enabled = false",
        "preset = false",
        "[toml]",
        "enabled = false",
        "[lint]",
        "enabled = true",
        "preset = true",
        "",
      ].join("\n"),
    },
    async (root) => {
      await commands.doctor?.({ cwd: root, fix: true, json: true, paths: [] });

      // Non-literal executable TS is refused without modifying any file.
      const dynamicConfig = [
        'import { defineConfig } from "oxlint";',
        `import preset from "./${OXLINT_GENERATED}";`,
        'const level = process.env.CI ? "error" : "warn";',
        'export default defineConfig({ extends: [preset], rules: { "no-console": level } });',
        "",
      ].join("\n");
      await Bun.write(path.join(root, OXLINT_ROOT), dynamicConfig);
      const beforeToml = await Bun.file(path.join(root, "ropes.toml")).text();

      const refused = await commands.preset?.({
        action: "adopt",
        cwd: root,
        json: true,
        paths: ["lint"],
        yes: true,
      });
      expect(refused?.exitCode).toBe(1);
      const refusedReport = RelocateReportSchema.parse(
        JSON.parse(refused?.output ?? "null")
      );
      expect(refusedReport.written).toBe(false);
      expect(refusedReport.stopped?.join(" ")).toContain("cannot be relocated");
      expect(await Bun.file(path.join(root, OXLINT_ROOT)).text()).toBe(
        dynamicConfig
      );
      expect(await Bun.file(path.join(root, "ropes.toml")).text()).toBe(
        beforeToml
      );

      // Static literal TS adopts cleanly into [tools.oxlint], then ejects back.
      const staticConfig = [
        'import { defineConfig } from "oxlint";',
        `import preset from "./${OXLINT_GENERATED}";`,
        'export default defineConfig({ extends: [preset], rules: { "no-console": "error" } });',
        "",
      ].join("\n");
      await Bun.write(path.join(root, OXLINT_ROOT), staticConfig);
      const adopted = await commands.preset?.({
        action: "adopt",
        cwd: root,
        json: true,
        paths: ["lint"],
        yes: true,
      });
      expect(adopted?.exitCode).toBe(0);
      expect(await Bun.file(path.join(root, "ropes.toml")).text()).toContain(
        "no-console"
      );
      expect(
        await Bun.file(path.join(root, OXLINT_GENERATED)).text()
      ).toContain('"no-console": "error"');

      const ejected = await commands.preset?.({
        action: "eject",
        cwd: root,
        json: true,
        paths: ["lint"],
        yes: true,
      });
      expect(ejected?.exitCode).toBe(0);
      expect(
        await Bun.file(path.join(root, "ropes.toml")).text()
      ).not.toContain("no-console");
      expect(await Bun.file(path.join(root, OXLINT_ROOT)).text()).toContain(
        '"no-console": "error"'
      );
    }
  );
});

test("parseStaticModuleConfig rejects executable expressions fail-closed", () => {
  const cases = [
    'import { defineConfig } from "oxlint";\nimport preset from "./.ropes/generated/oxlint.ts";\nimport extra from "./extra.ts";\nexport default defineConfig({ extends: [preset] });',
    'import { defineConfig } from "oxlint";\nimport preset from "./.ropes/generated/oxlint.ts";\nexport default defineConfig({ extends: [preset], rules: computeRules() });',
    'import { defineConfig } from "oxfmt";\nimport preset from "./.ropes/generated/oxfmt.ts";\nexport default defineConfig({ ...preset, printWidth: () => 80 });',
  ];
  for (const text of cases) {
    const mode = text.includes("oxfmt") ? "spread" : "extends";
    const pkg = mode === "spread" ? "oxfmt" : "oxlint";
    const result = parseStaticModuleConfig(text, {
      expectedImports: [`.ropes/generated/${pkg}.ts`],
      mode,
      pkg,
      rootPath: `${pkg}.config.ts`,
    });
    expect(result.ok).toBe(false);
  }
});
