import type { AdapterDescriptor } from "../adapters/adapter.ts";
import { toRootRelative } from "../config/root.ts";
import type { PlannedPath } from "../contracts/plan.ts";
import type { Operation } from "./command.ts";

/**
 * The files a run may read. Naming a path outside the root is an error.
 * Expanding a directory must not reach one either, so a symlink that leads
 * out of the root is dropped. The file an undivided engine starts from cannot
 * be dropped in silence: the run could then pass without that engine.
 */
export const pathsInside = async (
  root: string,
  entries: readonly PlannedPath[],
  named: ReadonlySet<string>,
  descriptors: readonly AdapterDescriptor[]
): Promise<Operation<readonly string[]>> => {
  const inside = await Promise.all(
    entries.map(async ({ path }) => {
      if (named.has(path)) {
        return true;
      }
      const located = await toRootRelative(root, root, path);
      return located.ok;
    })
  );
  for (const [index, { path, steps }] of entries.entries()) {
    const needs = descriptors.find(
      ({ id, owns, undivided }) =>
        undivided === true &&
        owns?.includes(path) === true &&
        steps.some(({ adapter }) => adapter === id)
    );
    if (inside[index] !== true && needs !== undefined) {
      return {
        error: `${path} links to a file outside the repository, so ${needs.tool} cannot check it. Keep the file in the repository, or switch ${needs.enabledBy} off.`,
        ok: false,
      };
    }
  }
  return {
    ok: true,
    value: entries.flatMap(({ path }, index) =>
      inside[index] === true ? [path] : []
    ),
  };
};
