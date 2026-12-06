import { LEGACY_MANAGED_DIR } from "../../contracts/managed-config.ts";
import type { ManagedDir } from "../../contracts/managed-config.ts";
import type { Adapter } from "../adapter.ts";
import { PRESET_BASE } from "../preset-base.ts";
import { moduleRoot } from "../root-module.ts";
import { shippedPreset } from "../shipped.ts";

/** The copy of the preset as this Ropes ships it. */
export const PRESET_PATH = `${LEGACY_MANAGED_DIR}/presets/oxfmt.ts`;

/** The tool's own config, which must build on the copy. */
export const ROOT_PATH = "oxfmt.config.ts";

/** The import the root config must hold, as the type check is told of it. */
export const rootImport = (managedDir: ManagedDir = LEGACY_MANAGED_DIR) => ({
  from: ROOT_PATH,
  to: `${managedDir}/presets/oxfmt.ts`,
});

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
 * keeps it needs Ultracite and the formatter installed. The root
 * `oxfmt.config.ts` spreads it. `signs` are the
 * root files that show a repository has a use for it, so a first Ropes
 * config is offered the preset.
 */
export const oxfmtPreset = (
  managedDir: ManagedDir = LEGACY_MANAGED_DIR,
  signs: readonly string[] = []
): Adapter => {
  const preset = rootImport(managedDir).to;
  return shippedPreset({
    builtOn: PRESET_BASE,
    comment: "//",
    enabledBy: "format.preset",
    id: "oxfmt-preset",
    offers: {
      own: CONFIG_FILES,
      runs: "the formatter",
      signs,
      table: "format",
    },
    path: preset,
    preset: "format",
    root: moduleRoot({
      fresh: `import { defineConfig } from "oxfmt";\n\nimport preset from "./${preset}";\n\nexport default defineConfig({ ...preset });\n`,
      path: ROOT_PATH,
      preset,
      siblings: [".oxfmtrc.json", ".oxfmtrc.jsonc", "oxfmt.config.mts"],
      table: "format",
      use: "spread it into the config",
    }),
    source: new URL("../../../presets/oxfmt.ts", import.meta.url),
    tool: "oxfmt",
  });
};
