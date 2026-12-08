import type { ToolTable } from "../../contracts/config.ts";

export interface OxlintProfile {
  readonly plugins?: readonly string[];
  readonly rules: Readonly<Record<string, unknown>>;
}

/**
 * Verified against pinned Oxlint 1.93.0 (`no-console`, `node/no-process-env`,
 * `unicorn/no-process-exit`) plus `ropes/no-nested-barrel` for nested index re-exports.
 */
export const OXLINT_PROFILES: Readonly<Record<string, OxlintProfile>> = {
  "subprocess-safety": {
    rules: {
      "ropes/no-inline-path-containment": "error",
      "ropes/no-one-shot-process-gone": "error",
      "ropes/no-shared-tmpdir-in-tests": "error",
      "ropes/no-unsanitized-git-env": "error",
    },
  },
  "ts-libraries": {
    plugins: ["node", "unicorn"],
    rules: {
      "no-console": "error",
      "node/no-process-env": "error",
      "ropes/no-nested-barrel": "error",
      "unicorn/no-process-exit": "error",
    },
  },
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export type ExpandedProfileTable =
  | { readonly ok: true; readonly table: ToolTable | undefined }
  | { readonly ok: false; readonly message: string };

/**
 * Expands `[tools.oxlint].profiles` (e.g. `profiles = ["ts-libraries"]`) into
 * concrete Oxlint `plugins` and `rules`, stripping `profiles` before emitting
 * `.ropes/generated/oxlint.ts`. Explicit user rules override profile defaults.
 */
export const expandOxlintProfiles = (
  table: ToolTable | undefined
): ExpandedProfileTable => {
  if (table === undefined || !("profiles" in table)) {
    return { ok: true, table };
  }
  const { profiles: rawProfiles, ...rest } = table;
  if (
    !Array.isArray(rawProfiles) ||
    !rawProfiles.every((entry): entry is string => typeof entry === "string")
  ) {
    return {
      message: `\`[tools.oxlint].profiles\` must be a list of profile names (available: ${Object.keys(OXLINT_PROFILES).join(", ")}).`,
      ok: false,
    };
  }
  const mergedRules: Record<string, unknown> = {};
  const mergedPlugins = new Set<string>();
  for (const name of rawProfiles) {
    const profile = Object.hasOwn(OXLINT_PROFILES, name)
      ? OXLINT_PROFILES[name]
      : undefined;
    if (profile === undefined) {
      return {
        message: `Unknown \`[tools.oxlint]\` profile "${name}". Available profiles: ${Object.keys(OXLINT_PROFILES).join(", ")}.`,
        ok: false,
      };
    }
    for (const plugin of profile.plugins ?? []) {
      mergedPlugins.add(plugin);
    }
    for (const [rule, setting] of Object.entries(profile.rules)) {
      mergedRules[rule] = setting;
    }
  }
  if (rest.rules !== undefined && !isRecord(rest.rules)) {
    return {
      message: "`[tools.oxlint.rules]` must be a table of rule settings.",
      ok: false,
    };
  }
  if (
    rest.plugins !== undefined &&
    (!Array.isArray(rest.plugins) ||
      !rest.plugins.every(
        (entry): entry is string => typeof entry === "string"
      ))
  ) {
    return {
      message: "`[tools.oxlint].plugins` must be a list of plugin names.",
      ok: false,
    };
  }
  const userRules = rest.rules ?? {};
  const userPlugins = rest.plugins ?? [];
  for (const plugin of userPlugins) {
    mergedPlugins.add(plugin);
  }
  return {
    ok: true,
    table: {
      ...rest,
      ...(mergedPlugins.size === 0
        ? {}
        : { plugins: [...mergedPlugins].toSorted() }),
      rules: { ...mergedRules, ...userRules },
    },
  };
};
