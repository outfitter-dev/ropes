import { z } from "zod";

import { PILOT_VERSION } from "../contracts/config.ts";
import { EditorSchema } from "../contracts/editor.ts";
import { InstallSchema } from "../contracts/install.ts";
import { TerminologySettingsSchema } from "../contracts/terminology.ts";
import { CompareSchema } from "./compare-code.ts";
import { DelegatesSchema } from "./delegates.ts";
import {
  Globs,
  OPT_IN,
  overrideSwitch,
  ProfileSchema,
  RuleSwitchSchema,
  TomlSchema,
} from "./tables.ts";

const OverrideSchema = z.strictObject({
  css: overrideSwitch("the matching CSS files are linted"),
  deadcode: overrideSwitch("the matching files are checked for dead code"),
  format: overrideSwitch("the matching files are held to the formatter"),
  lint: overrideSwitch("the matching files are linted"),
  markdown: ProfileSchema.optional(),
  paths: Globs.min(1).describe(
    "Root-relative globs. The settings beside them apply to matching files."
  ),
  rigging: overrideSwitch("deterministic check-placement checks run"),
  rules: RuleSwitchSchema.optional(),
  terminology: overrideSwitch("retired terminology is checked"),
  toml: TomlSchema.optional(),
  typescript: overrideSwitch("the matching files are type checked"),
  workflows: overrideSwitch("matching workflow files are checked"),
});
/**
 * The shape of `ropes.toml`.
 * The loader and the published JSON Schema both come from this definition.
 */
export const ConfigFileSchema = z.strictObject({
  compare: CompareSchema.optional(),
  css: OPT_IN.css.optional(),
  deadcode: OPT_IN.deadcode.optional(),
  delegates: DelegatesSchema.optional(),
  editor: EditorSchema.optional().describe(
    "Facts about text files that several tools must agree on. Ropes writes the root editor settings file from this table."
  ),
  exclude: Globs.optional().describe(
    "Root-relative globs for files Ropes leaves alone."
  ),
  format: OPT_IN.format.optional(),
  include: Globs.optional().describe(
    "Root-relative globs for the files Ropes checks. Left out, Ropes checks Markdown and TOML, and each kind of file a check that is switched on reads. Stated, the list is exact."
  ),
  install: InstallSchema.optional(),
  lint: OPT_IN.lint.optional(),
  markdown: ProfileSchema.optional(),
  overrides: z
    .array(OverrideSchema)
    .optional()
    .describe("Settings for some paths. A later entry wins over an earlier."),
  pilot: z
    .literal(PILOT_VERSION)
    .describe("The version of this unstable format. It must be stated."),
  rigging: OPT_IN.rigging.optional(),
  rules: OPT_IN.rules.optional(),
  skillset: OPT_IN.skillset.optional(),
  terminology: TerminologySettingsSchema.optional().describe(
    "Declarative retired terminology rules checked across all planned text files and tracked paths."
  ),
  toml: TomlSchema.optional(),
  tools: z
    .record(z.string().min(1), z.record(z.string(), z.unknown()))
    .optional()
    .describe(
      "One table for each tool, in the tool's own settings. Ropes copies it into the config it generates for that tool."
    ),
  typescript: OPT_IN.typescript.optional(),
  workflows: OPT_IN.workflows.optional(),
});

/**
 * The JSON Schema of `ropes.toml`, made from the definition the loader reads
 * with. Draft 7, because that is what TOML tooling validates against.
 * Unstable, like the format it describes.
 */
export const configJsonSchema = (title = "ropes.toml"): unknown =>
  z.toJSONSchema(
    ConfigFileSchema.meta({
      description:
        "The pilot config of Ropes. Unstable: it will change without notice.",
      title,
    }),
    { target: "draft-7" }
  );
