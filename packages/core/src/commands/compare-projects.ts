import type { Adapter } from "../adapters/adapter.ts";

/**
 * A comparison row stands for one adapter, so two projects under one
 * adapter would merge into a row that neither project earned. Refuse until
 * each project gets rows of its own.
 */
export const severalProjects = (
  adapters: readonly Adapter[]
): string | undefined => {
  const seen = new Set<string>();
  for (const { descriptor } of adapters) {
    if (descriptor.project === undefined) {
      continue;
    }
    if (seen.has(descriptor.id)) {
      return `rope compare reads one project per adapter, and ${descriptor.id} has several. Name a single project to compare it. rope check runs every named project.`;
    }
    seen.add(descriptor.id);
  }
  return undefined;
};
