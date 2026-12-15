import { expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { observeRepairPath } from "./repair-path.ts";

test("repair PATH evidence classifies a shim without retaining paths", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "ropes-tool-probe-"));
  try {
    const name = process.platform === "win32" ? "ast-grep.exe" : "ast-grep";
    const shim = path.join(directory, name);
    await symlink(process.execPath, shim);
    expect(await observeRepairPath(directory)).toEqual({
      command: "ast-grep",
      resolution: "symlink",
    });
    expect(await observeRepairPath(path.join(directory, "empty"))).toEqual({
      command: "ast-grep",
      resolution: "missing",
    });
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});
