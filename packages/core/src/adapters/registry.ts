import type { ToolTables } from "../contracts/config.ts";
import type { EditorSettings } from "../contracts/editor.ts";
import type { InstallSettings } from "../contracts/install.ts";
import { LEGACY_MANAGED_DIR } from "../contracts/managed-config.ts";
import type { ManagedDir } from "../contracts/managed-config.ts";
import type { Adapter } from "./adapter.ts";
import { rulesAdapter } from "./ast-grep/adapter.ts";
import { bunCheckAdapter } from "./bun-check/adapter.ts";
import { compilerApiAdapter } from "./bun-check/compatibility.ts";
import { bunFmtAdapter } from "./bun-fmt/adapter.ts";
import { bunInstallAdapter } from "./bun-install/adapter.ts";
import { editorTextAdapter } from "./editor-text/adapter.ts";
import { editorFileAdapter } from "./editorconfig/adapter.ts";
import { lycheeAdapter } from "./lychee/adapter.ts";
import {
  CONFIG_FILES as FORMAT_CONFIG_FILES,
  oxfmtPreset,
  rootImport as formatImport,
} from "./oxfmt/preset.ts";
import { oxlintAdapter } from "./oxlint/adapter.ts";
import { oxlintPreset, rootImport as lintImport } from "./oxlint/preset.ts";
import type { Pins } from "./pins.ts";
import { rumdlAdapter } from "./rumdl/adapter.ts";
import { RUMDL_TABLE, rumdlPresetAdapter } from "./rumdl/preset.ts";
import { taploAdapter } from "./taplo/adapter.ts";
import { tsconfigPreset } from "./tsconfig/preset.ts";

export { startTaploWorker as startBundledEngine } from "./taplo/wasm.ts";

/**
 * Root files that show a repository has source for the lint and formatter
 * presets, so a first Ropes config is offered them.
 */
const HAS_SOURCE = ["tsconfig.json"];

/**
 * The only place adapters are listed. Adding an engine is one new folder under
 * `adapters/` and one line here. Order is the order steps run on a file. Each
 * adapter is handed the version the repository pins for its tool. An engine's
 * shared config preset is an adapter too, kept in the engine's own folder,
 * and it is handed the table the Ropes config states for that engine. The
 * editor settings file is kept only when the config states its facts, and
 * until then its adapter keeps nothing. The
 * presets for the lint, format and TypeScript configs are off until the
 * config asks for each, and so are the lint engine, the type check and the
 * formatter, and the rules Ropes ships. The rules adapter is also handed the
 * folders of rules the repository names as its own. The
 * formatter is last, so in a fix it formats what the others wrote.
 */
export const adaptersFor = (
  pins: Pins,
  tables: ToolTables = {},
  editor?: EditorSettings,
  localRules?: readonly string[],
  managedDir: ManagedDir = LEGACY_MANAGED_DIR,
  install?: InstallSettings
): readonly Adapter[] => [
  editorFileAdapter(editor),
  editorTextAdapter(editor),
  bunInstallAdapter(install),
  rumdlPresetAdapter({ managedDir, table: tables[RUMDL_TABLE] }),
  oxlintPreset(managedDir, HAS_SOURCE),
  oxfmtPreset(managedDir, HAS_SOURCE),
  tsconfigPreset(managedDir),
  rumdlAdapter({ version: pins.rumdl }),
  lycheeAdapter(pins.lychee),
  taploAdapter({ version: pins.taplo }),
  oxlintAdapter({ version: pins.oxlint }),
  compilerApiAdapter(pins.bun, "tsconfig.json"),
  bunCheckAdapter({
    keptImports: [lintImport(managedDir), formatImport(managedDir)],
    version: pins.bun,
  }),
  rulesAdapter({ local: localRules, version: pins["ast-grep"] }),
  bunFmtAdapter({
    compatibilityConfigs: FORMAT_CONFIG_FILES,
    version: pins.bun,
  }),
];
