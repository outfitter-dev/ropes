import path from "node:path";

import type { ToolTable } from "../../contracts/config.ts";
import type { Adapter } from "../adapter.ts";
import type { NeedsEngine } from "../engine.ts";
import { ROPES_MANAGED_DIR } from "../managed.ts";
import { renderModuleGenerated } from "../module-generated.ts";
import { moduleRelocates } from "../module-relocate.ts";
import { PRESET_BASE } from "../preset-base.ts";
import { importsModule, moduleRoot } from "../root-module.ts";
import { shippedPreset } from "../shipped.ts";

/** The copy of the preset as this Ropes ships it. */
export const PRESET_PATH = `${ROPES_MANAGED_DIR}/presets/oxlint.ts`;

/** The config generated from `[tools.oxlint]` in `rope.toml`. */
export const GENERATED_PATH = `${ROPES_MANAGED_DIR}/oxlint.ts`;

/** The tool's own config, which builds on the generated layer. */
export const ROOT_PATH = "oxlint.config.ts";

/** The table under `[tools.*]` in `rope.toml` projected to `GENERATED_PATH`. */
export const OXLINT_TABLE = "oxlint";

const PRESET_IMPORT = "./presets/oxlint.ts";

const FRESH_ROOT = `import { defineConfig } from "oxlint";\n\nimport preset from "./${GENERATED_PATH}";\n\nexport default defineConfig({ ...preset });\n`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isRelativePluginSpecifier = (entry: unknown): boolean => {
  let specifier: string | undefined;
  if (typeof entry === "string") {
    specifier = entry;
  } else if (isRecord(entry) && typeof entry.specifier === "string") {
    ({ specifier } = entry);
  }
  return specifier !== undefined && /^\.{1,2}(?:\/|\\)/u.test(specifier);
};

const hasRelativeJsPlugin = (table: ToolTable): boolean => {
  if (
    Array.isArray(table.jsPlugins) &&
    table.jsPlugins.some(isRelativePluginSpecifier)
  ) {
    return true;
  }
  return (
    Array.isArray(table.overrides) &&
    table.overrides.some(
      (entry) =>
        isRecord(entry) &&
        Array.isArray(entry.jsPlugins) &&
        entry.jsPlugins.some(isRelativePluginSpecifier)
    )
  );
};

const isTypeAwareOff = (table: ToolTable | undefined): boolean =>
  table !== undefined &&
  isRecord(table.options) &&
  table.options.typeAware === false;

/** The imports the root and generated configs must hold, as the type check is told of them. */
export const keptImports = () => [
  { from: ROOT_PATH, to: GENERATED_PATH },
  { from: ROOT_PATH, to: PRESET_PATH },
  { from: GENERATED_PATH, to: PRESET_PATH },
];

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
 * keeps it needs Ultracite and the linter installed. `[tools.oxlint]`
 * projects to `.ropes/configs/oxlint.ts`, which extends the shipped preset,
 * and the root `oxlint.config.ts` extends the generated file.
 */
export const oxlintPreset = (
  signs: readonly string[] = [],
  table?: ToolTable
): Adapter => {
  const hasTable = table !== undefined && Object.keys(table).length > 0;
  const engine: NeedsEngine = {
    ...TYPE_AWARE,
    unless: {
      ...TYPE_AWARE.unless,
      generatedOff: isTypeAwareOff(table),
      generatedPath: GENERATED_PATH,
    },
  };
  return shippedPreset({
    builtOn: PRESET_BASE,
    comment: "//",
    enabledBy: "lint.preset",
    engine,
    generated: {
      path: GENERATED_PATH,
      want: () =>
        Promise.resolve(
          renderModuleGenerated({
            mode: "extends",
            pkg: "oxlint",
            presetImport: PRESET_IMPORT,
            table,
            tableName: OXLINT_TABLE,
          })
        ),
    },
    id: "oxlint-preset",
    offers: {
      own: [ROOT_PATH, ".oxlintrc.json"],
      runs: "lint",
      signs,
      table: "lint",
    },
    path: PRESET_PATH,
    preset: "lint",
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
      mode: "extends",
      pkg: "oxlint",
      presetImport: PRESET_IMPORT,
      presetPath: PRESET_PATH,
      rootPath: ROOT_PATH,
      table,
      tableName: OXLINT_TABLE,
      validateAdopt: (settings) =>
        hasRelativeJsPlugin(settings)
          ? `${ROOT_PATH} declares relative \`jsPlugins\` paths that cannot be relocated into \`[tools.${OXLINT_TABLE}]\` without breaking plugin resolution. Keep relative plugins in ${ROOT_PATH}.`
          : undefined,
    }),
    root: moduleRoot({
      ...(hasTable ? {} : { alsoAccept: [PRESET_PATH] }),
      fresh: FRESH_ROOT,
      path: ROOT_PATH,
      preset: GENERATED_PATH,
      siblings: [".oxlintrc.json"],
      table: "lint",
      use: "list it under `extends`",
    }),
    source: new URL("../../../presets/oxlint.ts", import.meta.url),
    table: OXLINT_TABLE,
    tool: "oxlint",
  });
};
