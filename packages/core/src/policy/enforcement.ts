import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { RopesConfig } from "../contracts/config.ts";
import {
  ANY_RULE,
  ENFORCEMENT_PREFIX,
  toolOwned,
} from "../contracts/enforcement.ts";

/** The tool a `<tool>/<rule>` name is for, when a registered adapter has that id. */
export const toolOf = (
  name: string,
  tools: ReadonlySet<string>
): string | undefined => {
  const slash = name.indexOf("/");
  const tool = name.slice(0, slash);
  const rule = name.slice(slash + 1);
  return slash > 0 &&
    rule !== "" &&
    (rule === ANY_RULE || toolOwned(rule)) &&
    tools.has(tool)
    ? tool
    : undefined;
};

/** The adapters that run a tool with rules of its own, not the Ropes setup. */
export const toolIds = (
  descriptors: readonly AdapterDescriptor[]
): ReadonlySet<string> =>
  new Set(
    descriptors.filter(({ setup }) => setup !== true).map(({ id }) => id)
  );

/**
 * A typo cannot silently leave the intended rule at its blocking default. A
 * shipped rule is known by its ID. A tool's own rule is named `<tool>/<rule>`,
 * and only the tool is checked: Ropes holds no list of the rules a tool has.
 */
export const unknownEnforcement = (
  config: RopesConfig,
  descriptors: readonly AdapterDescriptor[]
): string | undefined => {
  const known = new Set(
    descriptors.flatMap(({ packs }) =>
      (packs ?? []).flatMap(({ rules }) => rules)
    )
  );
  const tools = toolIds(descriptors);
  return [config.settings, ...config.overrides.map(({ settings }) => settings)]
    .flat()
    .map(({ key }) => key)
    .filter((key) => key.startsWith(ENFORCEMENT_PREFIX))
    .map((key) => key.slice(ENFORCEMENT_PREFIX.length))
    .find((rule) => !known.has(rule) && toolOf(rule, tools) === undefined);
};

/**
 * Rejects any `rules.enforcement` setting that makes a permanently advisory-only
 * rule blocking (directly or via `<tool>/*` wildcard, including UTC deadlines).
 */
export const advisoryOnlyViolation = (
  config: RopesConfig,
  descriptors: readonly AdapterDescriptor[]
): string | undefined => {
  const byRule = new Map<string, string>();
  const byTool = new Map<string, readonly string[]>();
  for (const descriptor of descriptors) {
    const locked = descriptor.advisoryOnlyRules ?? [];
    if (locked.length === 0) {
      continue;
    }
    byTool.set(descriptor.id, locked);
    for (const rule of locked) {
      byRule.set(rule, rule);
      byRule.set(`${descriptor.id}/${rule}`, rule);
    }
  }
  if (byRule.size === 0) {
    return undefined;
  }
  const settings = [
    ...config.settings,
    ...config.overrides.flatMap(({ settings: list }) => list),
  ];
  for (const setting of settings) {
    if (
      !setting.key.startsWith(ENFORCEMENT_PREFIX) ||
      setting.value === "advisory"
    ) {
      continue;
    }
    const name = setting.key.slice(ENFORCEMENT_PREFIX.length);
    const direct = byRule.get(name);
    if (direct !== undefined) {
      return `${config.file ?? "the config"}: rules.enforcement.${name} cannot be set to ${JSON.stringify(setting.value)} because "${direct}" is advisory-only and cannot block.`;
    }
    if (name.endsWith(`/${ANY_RULE}`)) {
      const tool = name.slice(0, -`/${ANY_RULE}`.length);
      const locked = byTool.get(tool);
      if (locked !== undefined && locked.length > 0) {
        return `${config.file ?? "the config"}: rules.enforcement.${name} cannot be set to ${JSON.stringify(setting.value)} because ${tool} includes advisory-only rules (${locked.join(", ")}) that cannot block.`;
      }
    }
  }
  return undefined;
};
