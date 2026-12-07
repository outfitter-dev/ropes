import { lstat } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE } from "../contracts/baseline.ts";
import type { RopesConfig } from "../contracts/config.ts";
import { protectedWriteAt } from "./protected-config.ts";
import { outside } from "./relocate.ts";

/** Why Ropes must not write the record at its path, if anything says so. */
export const blocked = async (
  root: string,
  target: string,
  config: RopesConfig
): Promise<string | undefined> => {
  const beyond = await outside(root, [{ path: BASELINE_FILE }]);
  if (beyond !== undefined) {
    return `${beyond} leads outside the repository, so Ropes will not write it.`;
  }
  const delegated = await protectedWriteAt(root, config, [BASELINE_FILE]);
  if (delegated !== undefined) {
    return delegated;
  }
  const found = await lstat(target).catch(() => null);
  if (found === null || found.isFile()) {
    return undefined;
  }
  return `${BASELINE_FILE} is ${found.isSymbolicLink() ? "a link" : "not a file"}, so Ropes will not write it.`;
};

/** Recorded files the plan leaves alone and that are no longer there. */
export const goneFrom = async (
  root: string,
  recorded: Iterable<string>,
  planned: ReadonlySet<string>
): Promise<string[]> => {
  const unplanned = [...recorded].filter((file) => !planned.has(file));
  const there = await Promise.all(
    unplanned.map((file) => Bun.file(path.join(root, file)).exists())
  );
  return unplanned.filter((_, index) => there[index] !== true);
};
