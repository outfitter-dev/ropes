import { devNull } from "node:os";
import path from "node:path";

const CANDIDATES = ["bunfig.toml", ".bunfig.toml"] as const;

/** Where a repository states formatter options outside a config file of their own. */
export const FORMATTER_TABLE = { files: CANDIDATES, table: "fmt" } as const;

/**
 * Returns the resolved repository-root bunfig path (`bunfig.toml` or
 * `.bunfig.toml`) when one exists, or `undefined` otherwise.
 */
export const rootBunfigPath = async (
  root: string
): Promise<string | undefined> => {
  const checks = await Promise.all(
    CANDIDATES.map(async (name) => {
      const file = path.resolve(root, name);
      return (await Bun.file(file).exists()) ? file : undefined;
    })
  );
  return checks.find((file) => file !== undefined);
};

/**
 * Pins `bun --config=<path>` to the repository root's own bunfig (or the
 * platform null device when none exists) so `bun fmt` never walks above `root`
 * into an ancestor workspace's `bunfig.toml` (for example, a parent `[fmt]`
 * `ignorePatterns = [".repos/"]` that would silently exclude every file).
 */
export const bunConfigFlag = async (root: string): Promise<string> => {
  const found = await rootBunfigPath(root);
  return `--config=${found ?? devNull}`;
};
