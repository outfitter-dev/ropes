import path from "node:path";

import { exec } from "../../../exec.ts";
import type { RanCode } from "../../../replaced.ts";
import type { ScriptReader } from "./names.ts";

/** Stands before the config in what the script's process prints. */
const MARK = "@@ropes-config@@";
/** Loads the script as its own runner would and prints what it exports. */
const CODE = `import { pathToFileURL } from "node:url";
const loaded = await import(pathToFileURL(process.argv[1]).href);
const config = await (loaded.default ?? loaded);
process.stdout.write("\\n${MARK}" + JSON.stringify(config));`;

const load = async (root: string, name: string): Promise<unknown> => {
  const node = Bun.which("node");
  if (node === null) {
    return undefined;
  }
  const { exitCode, stdout } = await exec(
    [node, "--input-type=module", "-e", CODE, path.join(root, name)],
    root
  );
  const at = stdout.lastIndexOf(MARK);
  return exitCode === 0 && at !== -1
    ? JSON.parse(stdout.slice(at + MARK.length))
    : undefined;
};

/**
 * A reader that runs a config script in a process of its own and takes what
 * it exports, as data. Each script runs once, and is added to `ran` before
 * it starts, so a script that fails is still named.
 */
export const scriptReader = (ran: RanCode[]): ScriptReader => {
  const read = new Map<string, Promise<unknown>>();
  return (root, name) => {
    const known = read.get(name);
    if (known !== undefined) {
      return known;
    }
    ran.push({ file: name, kind: "config" });
    const loading = load(root, name);
    read.set(name, loading);
    return loading;
  };
};
