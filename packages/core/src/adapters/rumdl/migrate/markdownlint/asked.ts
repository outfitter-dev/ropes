import { exec } from "../../../exec.ts";

const HEADER = "Enabled rules:";
const ROW = /^\s+-\s+(?<id>\S+)/u;

const run = async (
  command: string,
  root: string,
  args: readonly string[]
): Promise<{ readonly exitCode: number; readonly stdout: string } | null> => {
  try {
    return await exec([Bun.which(command) ?? command, ...args], root);
  } catch {
    return null;
  }
};

/**
 * The IDs of the rules the engine runs from the root, as the engine lists
 * them. Its lists of rules, its switches on single rules and the rules it
 * ships switched off all meet in that one list, so nothing here works the
 * answer out again. The engine is handed an empty document and no file, and
 * it keeps no cache. Null when it printed no list.
 */
export const running = async (
  command: string,
  root: string
): Promise<ReadonlySet<string> | null> => {
  const ran = await run(command, root, [
    "check",
    "--stdin",
    "--no-cache",
    "--verbose",
  ]);
  const lines = ran?.stdout.split("\n") ?? [];
  const start = lines.findIndex((line) => line.trim() === HEADER);
  if (ran?.exitCode !== 0 || start === -1) {
    return null;
  }
  const ids: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const id = ROW.exec(line)?.groups?.id;
    if (id === undefined) {
      break;
    }
    ids.push(id);
  }
  return new Set(ids);
};

/**
 * Whether the engine has an option of this name on the rule. It is asked
 * without the repository's config, which can state a key the engine does
 * not have and would then be given back as if it did.
 */
export const knows = async (
  command: string,
  root: string,
  id: string,
  key: string
): Promise<boolean> => {
  const ran = await run(command, root, [
    "--no-config",
    "config",
    "get",
    `${id}.${key}`,
  ]);
  return ran?.exitCode === 0;
};
