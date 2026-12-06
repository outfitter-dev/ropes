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
