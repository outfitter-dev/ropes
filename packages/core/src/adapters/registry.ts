import type { ToolTables } from "../contracts/config.ts";
import type { EditorSettings } from "../contracts/editor.ts";
import type { InstallSettings } from "../contracts/install.ts";
import type { RiggingSettings } from "../contracts/rigging.ts";
import type { TerminologySettings } from "../contracts/terminology.ts";
import { actionlintAdapter } from "./actionlint/adapter.ts";
import type { Adapter } from "./adapter.ts";
import { rulesAdapter } from "./ast-grep/adapter.ts";
import { biomeCssAdapter } from "./biome-css/adapter.ts";
import { bunCheckAdapter } from "./bun-check/adapter.ts";
import { compilerApiAdapter } from "./bun-check/compatibility.ts";
import { bunFmtAdapter } from "./bun-fmt/adapter.ts";
import { FORMATTER_TABLE } from "./bun-fmt/bunfig.ts";
import { bunInstallAdapter } from "./bun-install/adapter.ts";
import { editorTextAdapter } from "./editor-text/adapter.ts";
import { editorFileAdapter } from "./editorconfig/adapter.ts";
import { knipAdapter } from "./knip/adapter.ts";
import { lycheeAdapter } from "./lychee/adapter.ts";
import {
  CONFIG_FILES as FORMAT_CONFIG_FILES,
  keptImports as formatImports,
  OXFMT_TABLE,
  oxfmtPreset,
} from "./oxfmt/preset.ts";
import { oxlintAdapter } from "./oxlint/adapter.ts";
import {
  keptImports as lintImports,
  OXLINT_TABLE,
  oxlintPreset,
} from "./oxlint/preset.ts";
import type { Pins } from "./pins.ts";
import { riggingInspectAdapter } from "./rigging-inspect/adapter.ts";
import { rumdlAdapter } from "./rumdl/adapter.ts";
import { RUMDL_TABLE, rumdlPresetAdapter } from "./rumdl/preset.ts";
import { skillsetLintAdapter } from "./skillset-lint/adapter.ts";
import { taploAdapter } from "./taplo/adapter.ts";
import { terminologyAdapter } from "./terminology-text/adapter.ts";
import { inheritedPreset, tsconfigPreset } from "./tsconfig/preset.ts";

export { createAstCodemodEngine as createCodemodEngine } from "./ast-grep/codemod.ts";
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
  install?: InstallSettings,
  terminology?: TerminologySettings,
  rigging?: RiggingSettings
): readonly Adapter[] => [
  editorFileAdapter(editor),
  editorTextAdapter(editor),
  terminologyAdapter(terminology),
  bunInstallAdapter(install),
  rumdlPresetAdapter({ table: tables[RUMDL_TABLE] }),
  oxlintPreset(HAS_SOURCE, tables[OXLINT_TABLE]),
  oxfmtPreset(HAS_SOURCE, tables[OXFMT_TABLE], FORMATTER_TABLE),
  tsconfigPreset(),
  rumdlAdapter({ version: pins.rumdl }),
  lycheeAdapter(pins.lychee),
  taploAdapter({ version: pins.taplo }),
  actionlintAdapter({ version: pins.actionlint }),
  biomeCssAdapter({ version: pins.biome }),
  oxlintAdapter({
    programInputs: ["oxlint.config.ts", ".oxlintrc.json", "*.json", "*.jsonc"],
    version: pins.oxlint,
  }),
  knipAdapter({
    programInputs: [
      "knip.json",
      "knip.jsonc",
      ".knip.json",
      ".knip.jsonc",
      "knip.ts",
      "knip.config.ts",
      "knip.config.js",
      "knip.config.mjs",
      "knip.config.cjs",
      "knip.config.json",
      "package.json",
      "pnpm-workspace.yaml",
      ".yarnrc.yml",
      "tsconfig.json",
      "tsconfig.*.json",
    ],
    version: pins.knip,
  }),
  riggingInspectAdapter({ settings: rigging }),
  skillsetLintAdapter({ version: pins.skillset }),
  compilerApiAdapter(pins.bun, "tsconfig.json"),
  bunCheckAdapter({
    configFile: "tsconfig.json",
    inheritedPreset,
    keptImports: [...lintImports(), ...formatImports()],
    programInputs: ["tsconfig.json", "tsconfig.*.json", "*.json", "*.jsonc"],
    version: pins.bun,
  }),
  rulesAdapter({ local: localRules, version: pins["ast-grep"] }),
  bunFmtAdapter({
    compatibilityConfigs: FORMAT_CONFIG_FILES,
    version: pins.bun,
  }),
];

/** Recognize literal check invocations only. Discovery never invokes a tool. */
export const comparisonCandidate = (command: string): boolean => {
  const [tool, verb, ...args] = command.split(/ +/u);
  const options = [verb, ...args];
  const end = options.indexOf("--");
  const beforeEnd = end === -1 ? options : options.slice(0, end);
  if (tool === "tsc") {
    const index = beforeEnd.findLastIndex(
      (flag) => flag?.toLowerCase() === "--noemit"
    );
    return index !== -1 && beforeEnd[index + 1] !== "false";
  }
  const flags = new Set(beforeEnd);
  if (tool === "oxlint") {
    return !["--fix", "--fix-suggestions", "--fix-dangerously", "--init"].some(
      (flag) => flags.has(flag)
    );
  }
  return (
    (tool === "oxfmt" && flags.has("--check")) ||
    (tool === "bun" &&
      flags.has("--no-script") &&
      (verb === "check" || (verb === "fmt" && flags.has("--check"))))
  );
};
