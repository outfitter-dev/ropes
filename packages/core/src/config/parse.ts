import { z } from "zod";

import { DEFAULT_CONFIG, PILOT_VERSION } from "../contracts/config.ts";
import type {
  RopesConfig,
  ConfigOverride,
  ConfigResult,
  Sourced,
} from "../contracts/config.ts";
import { ENFORCEMENT_PREFIX } from "../contracts/enforcement.ts";
import type { EnforcementSetting } from "../contracts/enforcement.ts";
import type { PolicyValue, Provenance } from "../contracts/plan.ts";
import type { CompareSchema } from "./compare-code.ts";
import { ConfigFileSchema } from "./schema.ts";

const VersionedSchema = z.looseObject({ pilot: z.unknown().optional() });

/** Where a config table sits: its file, and the key prefix inside that file. */
export interface TableOrigin {
  /** Root-relative file name. */
  readonly file: string;
  /** Empty for a top-level policy. Nested table callers include the trailing dot. */
  readonly prefix: string;
}

const from = (origin: TableOrigin, key: string): Provenance => ({
  file: origin.file,
  key: `${origin.prefix}${key}`,
  kind: "file",
});

const sourced = <T>(
  value: T | undefined,
  fallback: Sourced<T>,
  source: Provenance
): Sourced<T> => (value === undefined ? fallback : { source, value });

/** The tables that hold settings, as a file or an override states them. */
type Switches = Readonly<Record<string, boolean | undefined>> | undefined;
/** The tables a file can state. An override states some of them. */
const SETTING_TABLES = [
  "css",
  "deadcode",
  "markdown",
  "toml",
  "format",
  "lint",
  "rigging",
  "rules",
  "skillset",
  "typescript",
  "workflows",
] as const;
type Tables = Readonly<
  Partial<Record<(typeof SETTING_TABLES)[number], Switches>>
>;

/** One setting per key the tables state, sourced under `prefix`. */
const settingsOf = (
  tables: Tables,
  origin: TableOrigin,
  prefix: string
): PolicyValue[] =>
  SETTING_TABLES.flatMap((table) =>
    Object.entries(tables[table] ?? {}).flatMap(([key, value]) =>
      value === undefined
        ? []
        : [
            {
              key: `${table}.${key}`,
              source: from(origin, `${prefix}${table}.${key}`),
              value,
            },
          ]
    )
  );

/** The defaults, with every key the file states replacing its default. */
const overDefaults = (stated: readonly PolicyValue[]): PolicyValue[] => {
  const keys = new Set(stated.map((setting) => setting.key));
  return [
    ...DEFAULT_CONFIG.settings.filter((setting) => !keys.has(setting.key)),
    ...stated,
  ];
};

const enforcementSettings = (
  settings: Readonly<Record<string, EnforcementSetting>> | undefined,
  origin: TableOrigin,
  prefix: string
): PolicyValue[] =>
  Object.entries(settings ?? {}).map(([rule, value]) => ({
    key: `${ENFORCEMENT_PREFIX}${rule}`,
    source: from(origin, `${prefix}${ENFORCEMENT_PREFIX}${rule}`),
    value,
  }));

const compareOf = (
  compare: z.infer<typeof CompareSchema> | undefined
): Pick<RopesConfig, "compare"> => (compare === undefined ? {} : { compare });

const baseSettings = (
  table: z.infer<typeof ConfigFileSchema>,
  origin: TableOrigin
): PolicyValue[] => {
  const { enforcement, enabled } = table.rules ?? {};
  const { enabled: checkTypes, preset } = table.typescript ?? {};
  const riggingSwitch =
    table.rigging?.enabled === undefined
      ? undefined
      : { enabled: table.rigging.enabled };
  return [
    ...settingsOf(
      {
        ...table,
        rigging: riggingSwitch,
        rules: { enabled },
        typescript: { enabled: checkTypes, preset },
      },
      origin,
      ""
    ),
    ...(table.editor?.check === undefined
      ? []
      : [
          {
            key: "editor.check",
            source: from(origin, "editor.check"),
            value: table.editor.check,
          },
        ]),
    ...(table.terminology === undefined
      ? []
      : [
          {
            key: "terminology.enabled",
            source: from(
              origin,
              table.terminology.enabled === undefined
                ? "terminology"
                : "terminology.enabled"
            ),
            value: table.terminology.enabled ?? true,
          },
        ]),
    ...enforcementSettings(enforcement, origin, ""),
  ];
};

const build = (
  table: z.infer<typeof ConfigFileSchema>,
  origin: TableOrigin
): RopesConfig => {
  const { local, off, packs } = table.rules ?? {};
  const {
    projects,
    required_inputs: requiredInputs,
    unchecked,
  } = table.typescript ?? {};
  const overrides: ConfigOverride[] = (table.overrides ?? []).map(
    (override, index) => {
      const { enforcement: levels, ...switches } = override.rules ?? {};
      const prefix = `overrides.${index}.`;
      return {
        paths: override.paths,
        settings: [
          ...settingsOf({ ...override, rules: switches }, origin, prefix),
          ...(override.terminology?.enabled === undefined
            ? []
            : [
                {
                  key: "terminology.enabled",
                  source: from(origin, `${prefix}terminology.enabled`),
                  value: override.terminology.enabled,
                },
              ]),
          ...enforcementSettings(levels, origin, prefix),
        ],
      };
    }
  );
  return {
    ...compareOf(table.compare),
    ...(table.delegates === undefined
      ? {}
      : {
          delegates: Object.entries(table.delegates).map(([tool, scope]) => ({
            ...scope,
            source: {
              file: origin.file,
              key: `${origin.prefix}delegates.${tool}`,
              kind: "file",
            },
            tool,
          })),
        }),
    ...(table.editor === undefined ? {} : { editor: table.editor }),
    ...(table.install === undefined ? {} : { install: table.install }),
    exclude: sourced(
      table.exclude,
      DEFAULT_CONFIG.exclude,
      from(origin, "exclude")
    ),
    file: origin.file,
    include: sourced(
      table.include,
      DEFAULT_CONFIG.include,
      from(origin, "include")
    ),
    overrides,
    ...(origin.prefix === "" ? {} : { prefix: origin.prefix }),
    ...(table.rigging === undefined ? {} : { rigging: table.rigging }),
    ...(local === undefined
      ? {}
      : { rulesLocal: { source: from(origin, "rules.local"), value: local } }),
    ...(off === undefined
      ? {}
      : { rulesOff: { source: from(origin, "rules.off"), value: off } }),
    ...(packs === undefined
      ? {}
      : { rulesPacks: { source: from(origin, "rules.packs"), value: packs } }),
    settings: overDefaults(baseSettings(table, origin)),
    ...(table.terminology === undefined
      ? {}
      : { terminology: table.terminology }),
    tools: table.tools ?? {},
    ...(projects === undefined
      ? {}
      : {
          typescript: {
            projects,
            requiredInputs: requiredInputs ?? [],
            unchecked: unchecked ?? [],
          },
        }),
  };
};

/**
 * Turns one parsed config table into a config. Checks the version marker
 * first, so an unknown version is never reported as a shape error.
 */
export const parseConfigTable = (
  table: unknown,
  origin: TableOrigin
): ConfigResult => {
  const { file } = origin;
  const versioned = VersionedSchema.safeParse(table);
  if (versioned.success && versioned.data.pilot === undefined) {
    return { error: { file, kind: "missing-version" }, ok: false };
  }
  if (versioned.success && versioned.data.pilot !== PILOT_VERSION) {
    return {
      error: { file, found: versioned.data.pilot, kind: "unknown-version" },
      ok: false,
    };
  }
  const parsed = ConfigFileSchema.safeParse(table);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${origin.prefix}${issue.path.join(".")}: ${issue.message}`
    );
    return { error: { file, issues, kind: "invalid" }, ok: false };
  }
  return { ok: true, value: build(parsed.data, origin) };
};
