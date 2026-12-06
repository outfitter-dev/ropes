import { LEGACY_MANAGED_DIR } from "../../contracts/managed-config.ts";
import type { ManagedDir } from "../../contracts/managed-config.ts";
import type { Adapter } from "../adapter.ts";
import type { NeedsEngine } from "../engine.ts";
import { PRESET_BASE } from "../preset-base.ts";
import { moduleRoot } from "../root-module.ts";
import { shippedPreset } from "../shipped.ts";

/** The copy of the preset as this Ropes ships it. */
export const PRESET_PATH = `${LEGACY_MANAGED_DIR}/presets/oxlint.ts`;

/** The tool's own config, which must build on the copy. */
export const ROOT_PATH = "oxlint.config.ts";

/** The import the root config must hold, as the type check is told of it. */
export const rootImport = (managedDir: ManagedDir = LEGACY_MANAGED_DIR) => ({
  from: ROOT_PATH,
  to: `${managedDir}/presets/oxlint.ts`,
});

/**
 * The preset turns on type-aware rules, which Oxlint runs through a
 * separate engine it does not ship. Without one, lint cannot start. Oxlint
 * looks for the engine as a command, so that is what is looked for here,
 * and a root config that sets `typeAware: false` needs none.
 */
export const TYPE_AWARE: NeedsEngine = {
  commands: ["tsrs-lint", "tsgolint"],
  install: "tsrs 7.1.0-beta.tsrs3",
  override: "OXLINT_TSGOLINT_PATH",
  purpose: "type-aware lint rules",
  unless: { path: ROOT_PATH, setting: "typeAware", table: "options" },
};

/**
 * The shared lint config. It builds on Ultracite, so a repository that
 * keeps it needs Ultracite and the linter installed. The root
 * `oxlint.config.ts` lists it under `extends`. `signs` are the
 * root files that show a repository has a use for it, so a first Ropes
 * config is offered the preset.
 */
export const oxlintPreset = (
  managedDir: ManagedDir = LEGACY_MANAGED_DIR,
  signs: readonly string[] = []
): Adapter => {
  const preset = rootImport(managedDir).to;
  return shippedPreset({
    builtOn: PRESET_BASE,
    comment: "//",
    enabledBy: "lint.preset",
    engine: TYPE_AWARE,
    id: "oxlint-preset",
    offers: {
      own: [ROOT_PATH, ".oxlintrc.json"],
      runs: "lint",
      signs,
      table: "lint",
    },
    path: preset,
    preset: "lint",
    root: moduleRoot({
      fresh: `import { defineConfig } from "oxlint";\n\nimport preset from "./${preset}";\n\nexport default defineConfig({ extends: [preset] });\n`,
      path: ROOT_PATH,
      preset,
      siblings: [".oxlintrc.json"],
      table: "lint",
      use: "list it under `extends`",
    }),
    source: new URL("../../../presets/oxlint.ts", import.meta.url),
    tool: "oxlint",
  });
};
