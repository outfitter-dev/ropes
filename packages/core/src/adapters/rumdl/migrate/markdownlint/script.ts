import path from "node:path";

import { exec } from "../../../exec.ts";
import type { AllowedCode, RanCode } from "../../../replaced.ts";
import { authorizeEntry } from "./authorization.ts";
import type { ScriptReader } from "./names.ts";

/** Stands before the config in what the script's process prints. */
const MARK = "@@ropes-config@@";
/** Stands for a value that is code, or that does not say what it holds. */
const OPAQUE = "[code]";
/**
 * Loads the script as its own runner would and prints what it exports. Each
 * setting is copied by itself from the object the runner would get, so a
 * setting that is a function, or an object that describes itself as empty,
 * still shows as set.
 */
const CODE = `import { pathToFileURL } from "node:url";
const loaded = await import(pathToFileURL(process.argv[1]).href);
const config = await (loaded.default ?? loaded);
const plain = (value) => {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? "${OPAQUE}" : JSON.parse(text);
  } catch {
    return "${OPAQUE}";
  }
};
const table = {};
if (config !== null && typeof config === "object") {
  for (const [key, value] of Object.entries({ ...config })) {
    if (value !== undefined) {
      table[key] = plain(value);
    }
  }
}
process.stdout.write("\\n${MARK}" + JSON.stringify(table));`;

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
export interface ScriptAccess {
  readonly read: ScriptReader;
  readonly refusal: () => string | undefined;
}

export const scriptReader = (
  ran: RanCode[],
  allowed: AllowedCode
): ScriptAccess => {
  const read = new Map<string, Promise<unknown>>();
  let refusal: string | undefined;
  const reader: ScriptReader = (root, name) => {
    const known = read.get(name);
    if (known !== undefined) {
      return known;
    }
    const loading = authorizeEntry(root, name, "config", allowed).then(
      async (leave) => {
        if (!leave.ok) {
          refusal = leave.reason;
          return null;
        }
        ran.push({ file: name, kind: "config" });
        return await load(root, name);
      }
    );
    read.set(name, loading);
    return loading;
  };
  return { read: reader, refusal: () => refusal };
};
