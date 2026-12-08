import type { PlannedPath } from "../contracts/plan.ts";

export interface PathGroup {
  readonly paths: readonly string[];
  readonly representative: PlannedPath;
}

const SAMPLE_LIMIT = 3;

const profileKey = (planned: PlannedPath): string => {
  const { path: _path, ...profile } = planned;
  return JSON.stringify(profile);
};

/** Groups planned paths that share the exact same resolved policy and steps. */
export const groupPlannedPaths = (
  entries: readonly PlannedPath[]
): readonly PathGroup[] => {
  const groups = new Map<
    string,
    { readonly paths: string[]; readonly representative: PlannedPath }
  >();
  for (const entry of entries) {
    const key = profileKey(entry);
    const existing = groups.get(key);
    if (existing === undefined) {
      groups.set(key, { paths: [entry.path], representative: entry });
    } else {
      existing.paths.push(entry.path);
    }
  }
  return [...groups.values()];
};

/** Formats a group header, preserving the single path name when size is 1. */
export const groupHeading = (paths: readonly string[]): string => {
  if (paths.length === 1) {
    return paths[0] ?? "";
  }
  const sample = paths.slice(0, SAMPLE_LIMIT).join(", ");
  const more = paths.length > SAMPLE_LIMIT ? ", ..." : "";
  return `${paths.length} files (e.g. ${sample}${more})`;
};
