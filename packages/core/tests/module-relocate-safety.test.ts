import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { renderModuleGenerated } from "../src/adapters/module-generated.ts";
import { parseStaticModuleConfig } from "../src/adapters/module-literal.ts";
import { oxlintPreset } from "../src/adapters/oxlint/preset.ts";
import { adaptersFor } from "../src/adapters/registry.ts";
import { runExplain } from "../src/commands/explain.ts";

const inRepo = async (
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
): Promise<void> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-mod-safe-"));
  try {
    await mkdir(path.join(root, ".git"));
    await Promise.all(
      Object.entries(files).map(([name, text]) =>
        Bun.write(path.join(root, name), text)
      )
    );
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("parseStaticModuleConfig decodes full JS escapes and rejects precedence inversions or duplicates", () => {
  const unicode = parseStaticModuleConfig(
    [
      'import { defineConfig } from "oxlint";',
      'import preset from "./.ropes/generated/oxlint.ts";',
      'export default defineConfig({ extends: [preset], ignorePatterns: ["\\u0064ist/**", "\\x61\\r\\n"] });',
    ].join("\n"),
    {
      expectedImports: [".ropes/generated/oxlint.ts"],
      mode: "extends",
      pkg: "oxlint",
      rootPath: "oxlint.config.ts",
    }
  );
  expect(unicode.ok).toBe(true);
  if (unicode.ok) {
    expect(unicode.settings).toEqual({
      ignorePatterns: ["dist/**", "a\r\n"],
    });
  }

  const badEscape = parseStaticModuleConfig(
    [
      'import preset from "./.ropes/generated/oxlint.ts";',
      'export default { ...preset, ignorePatterns: ["\\q"] };',
    ].join("\n"),
    {
      expectedImports: [".ropes/generated/oxlint.ts"],
      mode: "extends",
      pkg: "oxlint",
      rootPath: "oxlint.config.ts",
    }
  );
  expect(badEscape.ok).toBe(false);

  const preSpread = parseStaticModuleConfig(
    [
      'import preset from "./.ropes/generated/oxfmt.ts";',
      "export default { semi: false, ...preset };",
    ].join("\n"),
    {
      expectedImports: [".ropes/generated/oxfmt.ts"],
      mode: "spread",
      pkg: "oxfmt",
      rootPath: "oxfmt.config.ts",
    }
  );
  expect(preSpread.ok).toBe(false);

  const dupKey = parseStaticModuleConfig(
    [
      'import preset from "./.ropes/generated/oxfmt.ts";',
      "export default { ...preset, semi: false, semi: true };",
    ].join("\n"),
    {
      expectedImports: [".ropes/generated/oxfmt.ts"],
      mode: "spread",
      pkg: "oxfmt",
      rootPath: "oxfmt.config.ts",
    }
  );
  expect(dupKey.ok).toBe(false);
});

test("renderModuleGenerated rejects TOML Date values instead of emitting empty objects", () => {
  const rendered = renderModuleGenerated({
    mode: "spread",
    pkg: "oxfmt",
    presetImport: "./presets/oxfmt.ts",
    table: { created: new Date("2026-01-01T00:00:00Z") },
    tableName: "oxfmt",
  });
  expect(rendered.ok).toBe(false);
});

test("oxlintPreset refuses adopting relative jsPlugins and preserves ropes.toml comments on adopt/eject", async () => {
  await inRepo(
    {
      "oxlint.config.ts": [
        'import { defineConfig } from "oxlint";',
        'import preset from "./.ropes/generated/oxlint.ts";',
        'export default defineConfig({ ...preset, jsPlugins: ["./lint/local.ts"] });',
        "",
      ].join("\n"),
      "ropes.toml": [
        "# Keep this repository comment",
        "pilot = 0",
        "[lint]",
        "preset = true",
        "",
      ].join("\n"),
    },
    async (root) => {
      const adapter = oxlintPreset([], undefined);
      const relocated = await adapter.relocates?.adopt(root, {
        file: "ropes.toml",
        prefix: "",
        text: await Bun.file(path.join(root, "ropes.toml")).text(),
      });
      expect(relocated?.ok).toBe(false);
    }
  );

  await inRepo(
    {
      "oxlint.config.ts": [
        'import { defineConfig } from "oxlint";',
        'import preset from "./.ropes/generated/oxlint.ts";',
        'export default defineConfig({ ...preset, ignorePatterns: ["vendor/**"] });',
        "",
      ].join("\n"),
      "ropes.toml": [
        "# Keep this repository comment",
        "pilot = 0",
        "[lint]",
        "preset = true",
        "",
      ].join("\n"),
    },
    async (root) => {
      const adapter = oxlintPreset([], undefined);
      const adopted = await adapter.relocates?.adopt(root, {
        file: "ropes.toml",
        prefix: "",
        text: await Bun.file(path.join(root, "ropes.toml")).text(),
      });
      expect(adopted?.ok).toBe(true);
      if (adopted?.ok === true) {
        const tomlFile = adopted.files.find((f) => f.path === "ropes.toml");
        expect(tomlFile?.text).toContain("# Keep this repository comment");
        expect(tomlFile?.text).toContain("[tools.oxlint]");
      }
    }
  );
});

test("preset adopt succeeds when [tools.oxlint] already precedes other tables in ropes.toml", async () => {
  await inRepo(
    {
      ".ropes/generated/oxlint.ts":
        'import { defineConfig } from "oxlint";\nexport default defineConfig({});\n',
      "oxlint.config.ts": [
        'import { defineConfig } from "oxlint";',
        'import preset from "./.ropes/generated/oxlint.ts";',
        "export default defineConfig({",
        "  ...preset,",
        '  rules: { "no-console": "warn" },',
        "});",
        "",
      ].join("\n"),
      "ropes.toml": [
        "# Keep top comment",
        "pilot = 0",
        "[tools.oxlint]",
        'ignorePatterns = ["dist/**"]',
        "[tools.oxfmt]",
        "semi = false",
        "[lint]",
        "preset = true",
        "",
      ].join("\n"),
    },
    async (root) => {
      const adapter = oxlintPreset([], { ignorePatterns: ["dist/**"] });
      const adopted = await adapter.relocates?.adopt(root, {
        file: "ropes.toml",
        prefix: "",
        text: await Bun.file(path.join(root, "ropes.toml")).text(),
      });
      expect(adopted?.ok).toBe(true);
      if (adopted?.ok === true) {
        const tomlFile = adopted.files.find((f) => f.path === "ropes.toml");
        expect(tomlFile?.text).toContain("# Keep top comment");
        expect(tomlFile?.text).toContain("[tools.oxfmt]");
        expect(tomlFile?.text).toContain('no-console = "warn"');
      }
    }
  );
});

test("generated configs under [tools.oxfmt] semi = false do not trigger formatter steps on themselves", async () => {
  await inRepo(
    {
      "ropes.toml": [
        "pilot = 0",
        'include = ["src/**/*.ts"]',
        "[format]",
        "enabled = true",
        "preset = true",
        "[tools.oxfmt]",
        "semi = false",
        "",
      ].join("\n"),
      "src/a.ts": "export const a = 1\n",
    },
    async (root) => {
      const ran = await runExplain(
        { cwd: root, paths: [] },
        { adapters: adaptersFor },
        false
      );
      expect(ran.ok).toBe(true);
      if (!ran.ok) {
        return;
      }
      const generatedEntry = ran.value.plan.paths.find(
        (entry) => entry.path === ".ropes/generated/oxfmt.ts"
      );
      expect(generatedEntry).toBeDefined();
      const stepAdapters = (generatedEntry?.steps ?? []).map(
        (step) => step.adapter
      );
      expect(stepAdapters).not.toContain("bun-fmt");
    }
  );
});
