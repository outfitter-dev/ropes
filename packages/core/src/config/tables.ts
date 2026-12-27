import { z } from "zod";

import { EnforcementSettingSchema } from "../contracts/enforcement.ts";
import { RiggingSettingsSchema } from "../contracts/rigging.ts";

/** Reject absolute paths and a complete ".." segment, with either separator. */
const REPO_FOLDER =
  /^(?![\\/]|[A-Za-z]:)(?!(?:[\s\S]*[\\/])?\.\.(?:[\\/]|(?![\s\S])))/u;

export const Globs = z.array(z.string().min(1));
export const ProfileSchema = z.strictObject({
  enabled: z
    .boolean()
    .optional()
    .describe("Whether Markdown is checked. On unless set to false."),
  links: z
    .boolean()
    .optional()
    .describe(
      "Whether local Markdown links and heading fragments are checked. Off unless set to true; independent of style checking."
    ),
  preset: z
    .boolean()
    .optional()
    .describe(
      "Whether Ropes keeps the shared Markdown standard in the repository."
    ),
});
export const TomlSchema = z.strictObject({
  enabled: z
    .boolean()
    .optional()
    .describe("Whether TOML is checked. On unless set to false."),
});
/** A shared config that is kept only when the repository asks for it. */
const optInPreset = (what: string) =>
  z.strictObject({
    preset: z
      .boolean()
      .optional()
      .describe(
        `Whether Ropes keeps the shared ${what} in the repository. Off unless set to true.`
      ),
  });
/** The switch for an engine that is off until the repository asks for it. */
const optInSwitch = (what: string) => ({
  enabled: z
    .boolean()
    .optional()
    .describe(`Whether ${what}. Off unless set to true.`),
});
export const RuleSwitchSchema = z.strictObject({
  ...optInSwitch("the structural rules are run"),
  enforcement: z
    .record(z.string().min(1), EnforcementSettingSchema)
    .optional()
    .describe(
      "Enforcement for a shipped rule ID, a tool's own rule as <tool>/<rule>, or every rule of a tool as <tool>/*: advisory, blocking, or a UTC deadline (YYYY-MM-DD). Unstated rules retain their blocking behavior."
    ),
});
export const OPT_IN = {
  css: z.strictObject(optInSwitch("CSS files are linted")),
  deadcode: z.strictObject(
    optInSwitch("unused files, exports, and dependencies are checked")
  ),
  format: optInPreset("formatter config").extend(
    optInSwitch("files are held to the formatter")
  ),
  lint: optInPreset("lint config").extend(
    optInSwitch("TypeScript and JavaScript are linted")
  ),
  rigging: RiggingSettingsSchema,
  rules: RuleSwitchSchema.extend({
    local: z
      .array(
        z
          .string()
          .min(1)
          .regex(REPO_FOLDER, "must be a folder inside the repository")
      )
      .optional()
      .describe(
        "Root-relative folders of the repository's own rules. They run beside the shipped ones."
      ),
    off: z
      .array(z.string().min(1))
      .optional()
      .describe("Shipped rule packs and rules, by name, that are not run."),
    packs: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "Shipped rule packs, by name, that are run. `rope rules adopt` writes this."
      ),
  }),
  skillset: z.strictObject(
    optInSwitch("Skillset lints the workspace's skills and plugins")
  ),
  typescript: optInPreset("TypeScript compiler options")
    .extend({
      ...optInSwitch("TypeScript is type checked"),
      projects: z
        .array(z.string().min(1).regex(REPO_FOLDER))
        .min(1)
        .optional()
        .describe(
          "Repository-relative compiler configs to check as complete projects instead of individual files. Each runs as its own check. Requires enabled = true."
        ),
      required_inputs: z
        .array(z.string().min(1).regex(REPO_FOLDER))
        .optional()
        .describe(
          "Exact repository-relative paths that must belong to at least one named project, including generated declarations."
        ),
      unchecked: z
        .array(z.string().min(1).regex(REPO_FOLDER))
        .min(1)
        .optional()
        .describe(
          "Repository-relative compiler configs that Ropes deliberately leaves unchecked, such as editor-only test configs. Each must exist and must not also be in projects. Requires projects."
        ),
    })
    .refine(
      (settings) =>
        settings.projects === undefined || settings.enabled === true,
      {
        message: "projects requires enabled = true",
      }
    )
    .refine(
      (settings) =>
        settings.projects === undefined ||
        new Set(settings.projects).size === settings.projects.length,
      { message: "projects names a config more than once" }
    )
    .refine(
      (settings) =>
        settings.unchecked === undefined || settings.projects !== undefined,
      { message: "unchecked requires projects" }
    )
    .refine(
      (settings) =>
        settings.unchecked === undefined ||
        new Set(settings.unchecked).size === settings.unchecked.length,
      { message: "unchecked names a config more than once" }
    )
    .refine(
      (settings) =>
        !(settings.unchecked ?? []).some((file) =>
          (settings.projects ?? []).includes(file)
        ),
      { message: "a config cannot be in both projects and unchecked" }
    )
    .refine(
      (settings) =>
        settings.required_inputs === undefined ||
        settings.projects !== undefined,
      {
        message: "required_inputs requires projects",
      }
    ),
  workflows: z.strictObject(
    optInSwitch("GitHub Actions workflow files are checked")
  ),
};
export const overrideSwitch = (what: string) =>
  z
    .strictObject({
      enabled: z.boolean().optional().describe(`Whether ${what}.`),
    })
    .optional();
