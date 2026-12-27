import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { RopesConfig } from "../contracts/config.ts";
import { delegatedAdapter, delegatedScope } from "./delegates.ts";
import { compileGlobs } from "./glob.ts";

/** Whether the config's own settings switch an undivided engine on. */
export const undividedOn = (
  config: RopesConfig,
  { enabledBy, undivided }: AdapterDescriptor
): boolean =>
  undivided === true &&
  config.settings.some(({ key, value }) => key === enabledBy && value === true);

/**
 * Why the config would run an undivided engine on part of its workspace, or on
 * none of it. A delegation would otherwise win without a word, and an excluded
 * manifest could leave no step, so a run could pass with the engine left out.
 */
export const undividedConflict = (
  config: RopesConfig,
  descriptors: readonly AdapterDescriptor[],
  paths: readonly string[]
): string | undefined => {
  const file = config.file ?? "the config";
  const excluded = compileGlobs(config.exclude.value);
  const at = delegatedScope(config);
  for (const descriptor of descriptors) {
    if (!undividedOn(config, descriptor)) {
      continue;
    }
    const owns = descriptor.owns ?? [];
    const hidden = owns.find((path) => excluded(path));
    if (hidden !== undefined) {
      return `${file}: ${descriptor.enabledBy} is true, and \`exclude\` leaves out ${hidden}, which ${descriptor.tool} needs. Remove one of these settings.`;
    }
    for (const path of new Set([...owns, ...paths])) {
      if (
        descriptor.pathPrefixes?.some((prefix) => path.startsWith(prefix)) ===
        false
      ) {
        continue;
      }
      const owner = at(path).find((delegated) =>
        delegatedAdapter(descriptor, [delegated])
      );
      if (owner !== undefined) {
        const key =
          owner.source.kind === "file" ? owner.source.key : "a delegation";
        return `${file}: ${descriptor.enabledBy} is true, and ${key} hands ${path} to ${owner.tool}. ${descriptor.tool} checks the whole workspace or none of it. Switch it off, or set \`domains\` in ${key} to the work ${owner.tool} does.`;
      }
    }
  }
  return undefined;
};
