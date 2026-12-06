import { lstat } from "node:fs/promises";
import path from "node:path";

import type { Adapter } from "../adapters/adapter.ts";
import { chunkPaths } from "../adapters/batch.ts";
import type { Plan } from "../contracts/plan.ts";
import { probeAdapter, versionProblem } from "../runner/ready.ts";

/** By adapter id, the planned files its own tool leaves out. */
export type ToolIgnores = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The planned files one tool would pass over. Each is named to the tool
 * outright, so a file is only missing from its answer when its ignore
 * settings or its config leave it out. A tool the runner would not accept,
 * or one whose list cannot be read, decides nothing: its steps stay planned
 * and report the problem themselves.
 */
const ignoredBy = async (
  adapter: Adapter,
  plan: Plan
): Promise<readonly string[]> => {
  const { covers, descriptor } = adapter;
  const planned = plan.paths.flatMap((entry) => {
    const step = entry.steps.find(
      (candidate) =>
        candidate.adapter === descriptor.id && candidate.setup !== true
    );
    return step === undefined ? [] : [{ entry, step }];
  });
  if (covers === undefined || planned.length === 0) {
    return [];
  }
  // A tool cannot list a file that is not there, so only a plain file on
  // disk is asked about. The disk is read, not the walk: a kept file git
  // ignores is planned too. A link is not asked about, since a tool may
  // list its target and not the link, which says nothing of its ignores.
  const there = await Promise.all(
    planned.map(async ({ entry }) => {
      const found = await lstat(path.join(plan.root, entry.path)).catch(
        () => null
      );
      return found?.isFile() === true;
    })
  );
  const mine = planned.filter((_, index) => there[index] === true);
  const [first] = mine;
  if (first === undefined) {
    return [];
  }
  const { tolerates, tool, versionRange } = first.step;
  const found = await probeAdapter(adapter, process.platform, plan.root);
  if (
    found.problem !== undefined ||
    versionProblem(tool, found.version, versionRange, tolerates) !== undefined
  ) {
    return [];
  }
  const paths = mine.map(({ entry }) => entry.path);
  const lists = await Promise.all(
    chunkPaths(paths).map((part) => covers(plan.root, part))
  );
  const taken = new Set<string>();
  for (const list of lists) {
    if (!list.ok) {
      return [];
    }
    for (const file of list.files) {
      taken.add(file);
    }
  }
  return paths.filter((file) => !taken.has(file));
};

export type AskTools = (
  adapters: readonly Adapter[],
  plan: Plan
) => Promise<ToolIgnores | undefined>;

/**
 * Asks each tool that can list its files which of the planned ones it
 * would pass over. It runs no check and writes nothing itself. A tool loads
 * its own config to answer, as it does when it checks, so only the verbs
 * that start the tools ask: `doctor` and the setup verbs do not.
 */
export const toolIgnores: AskTools = async (adapters, plan) => {
  const answers = await Promise.all(
    adapters.map(
      async (adapter) =>
        [adapter.descriptor.id, await ignoredBy(adapter, plan)] as const
    )
  );
  const ignored = answers.filter(([, files]) => files.length > 0);
  return ignored.length === 0
    ? undefined
    : new Map(ignored.map(([id, files]) => [id, new Set(files)]));
};
