import { test } from "bun:test";
import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { localBin } from "../../../tests/local-bin.ts";
import { runTestGit } from "./git-env.ts";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const WORKSPACE_NODE_MODULES = path.join(WORKSPACE_ROOT, "node_modules");
const KNIP_BIN = localBin(WORKSPACE_ROOT, "knip");
export const withKnip = (name: string, body: () => Promise<void>) => {
  if (KNIP_BIN.available) {
    test(name, body);
  } else {
    test.skip(`${name} (${KNIP_BIN.reason})`, body);
  }
};

export const makeRepo = async (
  files: Record<string, string>,
  linkNodeModules = true
): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-knip-"));
  if (linkNodeModules) {
    await symlink(
      WORKSPACE_NODE_MODULES,
      path.join(root, "node_modules"),
      "dir"
    );
    await Bun.write(path.join(root, ".gitignore"), "node_modules/\n");
  }
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const full = path.join(root, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await Bun.write(full, content);
    })
  );
  await runTestGit(root, "init", "-b", "main");
  await runTestGit(root, "add", ".");
  await runTestGit(root, "commit", "-m", "initial");
  return root;
};
