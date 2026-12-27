import type { AdapterDescriptor } from "../adapters/adapter.ts";
import { toRootRelative } from "../config/root.ts";
import type { PlannedPath } from "../contracts/plan.ts";
import type { Operation } from "./command.ts";

/**
 * The files a run may read. Naming a path outside the root is an error.
 * Expanding a directory must not reach one either, so a symlink that leads
 * out of the root is dropped. The file an undivided engine starts from cannot
 * be dropped in silence: the run could then pass without that engine. The
 * engine reads that file whatever was selected, so a planned step is enough.
 */
export const pathsInside = async (
  root: string,
  entries: readonly PlannedPath[],
  named: ReadonlySet<string>,
  descriptors: readonly AdapterDescriptor[]
): Promise<Operation<readonly string[]>> => {
  const isInside = async (file: string): Promise<boolean> => {
    const located = await toRootRelative(root, root, file);
    return located.ok;
  };
  const planned = new Set(
    entries.flatMap(({ steps }) => steps.map(({ adapter }) => adapter))
  );
  const started = descriptors
    .filter(({ id, undivided }) => undivided === true && planned.has(id))
    .flatMap(({ enabledBy, owns, tool }) =>
      (owns ?? []).map((file) => ({ enabledBy, file, tool }))
    );
  const [inside, startsInside] = await Promise.all([
    Promise.all(
      entries.map(async ({ path }) => named.has(path) || (await isInside(path)))
    ),
    Promise.all(started.map(async ({ file }) => await isInside(file))),
  ]);
  const lost = started.find((_, index) => startsInside[index] !== true);
  if (lost !== undefined) {
    return {
      error: `${lost.file} links to a file outside the repository, so ${lost.tool} cannot check it. Keep the file in the repository, or switch ${lost.enabledBy} off.`,
      ok: false,
    };
  }
  return {
    ok: true,
    value: entries.flatMap(({ path }, index) =>
      inside[index] === true ? [path] : []
    ),
  };
};
