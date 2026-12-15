import path from "node:path";

import { BASELINE_FILE } from "../../contracts/baseline.ts";
import type { ToolTable } from "../../contracts/config.ts";
import type { Adapter } from "../adapter.ts";
import type { NeedsEngine } from "../engine.ts";
import { ROPES_MANAGED_DIR } from "../managed.ts";
import type { Wanted } from "../managed.ts";
import { renderModuleGenerated } from "../module-generated.ts";
import { moduleRelocates } from "../module-relocate.ts";
import { PRESET_BASE } from "../preset-base.ts";
import { importsModule, moduleRoot } from "../root-module.ts";
import { shippedText } from "../shipped-text.ts";
import { shippedPreset } from "../shipped.ts";
import {
  mergeMaxLinesCeilings,
  parseMaxLinesRule,
  readBaselineMaxLines,
} from "./max-lines.ts";
import { expandOxlintProfiles } from "./profiles.ts";

/** The copy of the preset as this Ropes ships it. */
export const PRESET_PATH = `${ROPES_MANAGED_DIR}/presets/oxlint.ts`;

/** The prebuilt self-contained Ropes Oxlint plugin written beside the generated config. */
export const PLUGIN_PATH = `${ROPES_MANAGED_DIR}/oxlint-plugin.mjs`;

/** The config generated from `[tools.oxlint]` in `ropes.toml`. */
export const GENERATED_PATH = `${ROPES_MANAGED_DIR}/oxlint.ts`;

/** The tool's own config, which builds on the generated layer. */
export const ROOT_PATH = "oxlint.config.ts";

/** The table under `[tools.*]` in `ropes.toml` projected to `GENERATED_PATH`. */
export const OXLINT_TABLE = "oxlint";

const PRESET_IMPORT = "./presets/oxlint.ts";
const PLUGIN_SOURCE = new URL(
  "../../../presets/oxlint-plugin.mjs",
  import.meta.url
);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hasRopesRule = (rules: unknown): boolean =>
  isRecord(rules) && Object.keys(rules).some((key) => key.startsWith("ropes/"));

/** True when `[tools.oxlint]` configures any `ropes/*` rule (top-level or override). */
export const usesRopesPlugin = (table: ToolTable | undefined): boolean => {
  if (table === undefined) {
    return false;
  }
  if (hasRopesRule(table.rules)) {
    return true;
  }
  return (
    Array.isArray(table.overrides) &&
    table.overrides.some(
      (entry) => isRecord(entry) && hasRopesRule(entry.rules)
    )
  );
};

const FRESH_ROOT = `import { defineConfig } from "oxlint";\n\nimport preset from "./${GENERATED_PATH}";\n\nexport default defineConfig({ ...preset });\n`;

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

const renderOxlintGenerated = async (
  root: string,
  table: ToolTable | undefined
): Promise<Wanted> => {
  const expanded = expandOxlintProfiles(table);
  if (!expanded.ok) {
    return { message: expanded.message, ok: false };
  }
  const effectiveTable = expanded.table;
  const needsPlugin = usesRopesPlugin(effectiveTable);
  const flatMaxLines = parseMaxLinesRule(effectiveTable);
  let ceilings: Readonly<Record<string, number>> | undefined;
  if (flatMaxLines !== null) {
    const read = await readBaselineMaxLines(root);
    if (!read.ok) {
      return { message: read.message, ok: false };
    }
    ceilings = read.value;
  }
  return renderModuleGenerated({
    ...(needsPlugin
      ? {
          extraDecls: [
            'const ropesPlugin = fileURLToPath(new URL("oxlint-plugin.mjs", import.meta.url));',
          ],
          extraImports: ['import { fileURLToPath } from "node:url";'],
          prependArrayKeys: [
            { key: "ignorePatterns", rawItem: JSON.stringify(PLUGIN_PATH) },
            { key: "jsPlugins", rawItem: "ropesPlugin" },
          ],
        }
      : {}),
    mode: "extends",
    pkg: "oxlint",
    presetImport: PRESET_IMPORT,
    table: mergeMaxLinesCeilings(effectiveTable, ceilings),
    tableName: OXLINT_TABLE,
  });
};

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
 * projects to `.ropes/generated/oxlint.ts`, which extends the shipped preset,
 * and the root `oxlint.config.ts` spreads the generated file.
 */
export const oxlintPreset = (
  signs: readonly string[] = [],
  table?: ToolTable
): Adapter => {
  const expanded = expandOxlintProfiles(table);
  const effectiveTable = expanded.ok ? expanded.table : table;
  const hasTable = table !== undefined && Object.keys(table).length > 0;
  const needsPlugin = usesRopesPlugin(effectiveTable);
  const flatMaxLines = parseMaxLinesRule(effectiveTable);
  const engine: NeedsEngine = {
    ...TYPE_AWARE,
    unless: {
      ...TYPE_AWARE.unless,
      generatedOff: isTypeAwareOff(effectiveTable),
      generatedPath: GENERATED_PATH,
    },
  };
  return shippedPreset({
    builtOn: PRESET_BASE,
    comment: "//",
    enabledBy: "lint.preset",
    engine,
    ...(needsPlugin
      ? {
          extraFiles: [
            {
              layer: "preset" as const,
              path: PLUGIN_PATH,
              want: async () => ({
                ok: true,
                text: await shippedText(PLUGIN_SOURCE),
              }),
            },
          ],
          nonSourceOwned: [PLUGIN_PATH],
        }
      : {}),
    generated: {
      ...(flatMaxLines === null ? {} : { beside: [BASELINE_FILE] }),
      path: GENERATED_PATH,
      want: (root) => renderOxlintGenerated(root, table),
    },
    ...(flatMaxLines === null
      ? {}
      : {
          maxLines: {
            checker: "oxlint",
            max: flatMaxLines.max,
            skipBlankLines: flatMaxLines.skipBlankLines,
            skipComments: flatMaxLines.skipComments,
          },
        }),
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
      renderGenerated: (root, merged) => renderOxlintGenerated(root, merged),
      rootPath: ROOT_PATH,
      table,
      tableName: OXLINT_TABLE,
      validateAdopt: (settings) =>
        hasRelativeJsPlugin(settings)
          ? `${ROOT_PATH} declares relative \`jsPlugins\` paths that cannot be relocated into \`[tools.${OXLINT_TABLE}]\` without breaking plugin resolution. Keep relative plugins in ${ROOT_PATH}.`
          : undefined,
      validateEject: (existing) => {
        if ("profiles" in existing) {
          return `\`[tools.${OXLINT_TABLE}].profiles\` is a Ropes profile setting that Oxlint does not accept directly in ${ROOT_PATH}. Expand or remove \`profiles\` before ejecting.`;
        }
        return usesRopesPlugin(existing)
          ? `\`[tools.${OXLINT_TABLE}]\` configures \`ropes/*\` rules that rely on Ropes' managed \`${PLUGIN_PATH}\` plugin registration. Keep \`ropes/*\` rules in \`[tools.${OXLINT_TABLE}]\` or register \`${PLUGIN_PATH}\` in ${ROOT_PATH} by hand.`
          : undefined;
      },
    }),
    root: moduleRoot({
      ...(hasTable ? {} : { alsoAccept: [PRESET_PATH] }),
      fresh: FRESH_ROOT,
      path: ROOT_PATH,
      preset: GENERATED_PATH,
      siblings: [".oxlintrc.json"],
      table: "lint",
      use: "spread it or list it under `extends`",
    }),
    source: new URL("../../../presets/oxlint.ts", import.meta.url),
    table: OXLINT_TABLE,
    tool: "oxlint",
  });
};
