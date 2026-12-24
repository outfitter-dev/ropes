import path from "node:path";

import type { ToolTable } from "../../contracts/config.ts";
import type { Adapter } from "../adapter.ts";
import { ROPES_MANAGED_DIR } from "../managed.ts";
import { renderModuleGenerated } from "../module-generated.ts";
import { moduleRelocates } from "../module-relocate.ts";
import { PRESET_BASE } from "../preset-base.ts";
import type { SharedConfig } from "../proposal.ts";
import { importsModule, moduleRoot } from "../root-module.ts";
import { shippedPreset } from "../shipped.ts";

/** The copy of the preset as this Ropes ships it. */
export const PRESET_PATH = `${ROPES_MANAGED_DIR}/presets/oxfmt.ts`;

/** The config generated from `[tools.oxfmt]` in `ropes.toml`. */
export const GENERATED_PATH = `${ROPES_MANAGED_DIR}/oxfmt.ts`;

/** The tool's own config, which builds on the generated layer. */
export const ROOT_PATH = "oxfmt.config.ts";

/** The table under `[tools.*]` in `ropes.toml` projected to `GENERATED_PATH`. */
export const OXFMT_TABLE = "oxfmt";

const PRESET_IMPORT = "./presets/oxfmt.ts";

const FRESH_ROOT = `import { defineConfig } from "oxfmt";\n\nimport preset from "./${GENERATED_PATH}";\n\nexport default defineConfig({ ...preset });\n`;

/** The imports the root and generated configs must hold, as the type check is told of them. */
export const keptImports = () => [
  { from: ROOT_PATH, to: GENERATED_PATH },
  { from: ROOT_PATH, to: PRESET_PATH },
  { from: GENERATED_PATH, to: PRESET_PATH },
];

/** Compatibility config names the repository's formatter can discover. */
export const CONFIG_FILES = [
  ".oxfmtrc",
  ".oxfmtrc.json",
  ".oxfmtrc.jsonc",
  ".oxfmtrc.yaml",
  ".oxfmtrc.yml",
  ".oxfmtrc.toml",
  ROOT_PATH,
  "oxfmt.config.mts",
  "oxfmt.config.cts",
  "oxfmt.config.js",
  "oxfmt.config.mjs",
  "oxfmt.config.cjs",
] as const;

/**
 * The shared formatter config. It builds on Ultracite, so a repository that
 * keeps it needs Ultracite and the formatter installed. `[tools.oxfmt]`
 * projects to `.ropes/generated/oxfmt.ts`, which spreads the shipped preset,
 * and the root `oxfmt.config.ts` spreads the generated file.
 */
export const oxfmtPreset = (
  signs: readonly string[] = [],
  table?: ToolTable,
  shared?: SharedConfig
): Adapter => {
  const hasTable = table !== undefined && Object.keys(table).length > 0;
  return shippedPreset({
    builtOn: PRESET_BASE,
    comment: "//",
    enabledBy: "format.preset",
    generated: {
      path: GENERATED_PATH,
      want: () =>
        Promise.resolve(
          renderModuleGenerated({
            mode: "spread",
            pkg: "oxfmt",
            presetImport: PRESET_IMPORT,
            table,
            tableName: OXFMT_TABLE,
          })
        ),
    },
    id: "oxfmt-preset",
    offers: {
      own: CONFIG_FILES,
      runs: "the formatter",
      ...(shared === undefined ? {} : { shared }),
      signs,
      table: "format",
    },
    path: PRESET_PATH,
    preset: "format",
    readsGeneratedConfig: async (root, file) =>
      file === ROOT_PATH &&
      importsModule(
        await Bun.file(path.join(root, file)).text(),
        ROOT_PATH,
        GENERATED_PATH
      ),
    relocates: moduleRelocates({
      freshRoot: FRESH_ROOT,
      generatedPath: GENERATED_PATH,
      mode: "spread",
      pkg: "oxfmt",
      presetImport: PRESET_IMPORT,
      presetPath: PRESET_PATH,
      rootPath: ROOT_PATH,
      table,
      tableName: OXFMT_TABLE,
    }),
    root: moduleRoot({
      ...(hasTable ? {} : { alsoAccept: [PRESET_PATH] }),
      fresh: FRESH_ROOT,
      path: ROOT_PATH,
      preset: GENERATED_PATH,
      siblings: [".oxfmtrc.json", ".oxfmtrc.jsonc", "oxfmt.config.mts"],
      table: "format",
      use: "spread it into the config",
    }),
    source: new URL("../../../presets/oxfmt.ts", import.meta.url),
    table: OXFMT_TABLE,
    tool: "oxfmt",
  });
};
