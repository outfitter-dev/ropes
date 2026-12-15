import { lstat, mkdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";

import type { RepairPathProbe } from "@ropes/core";

/** Classify one fixture lookup without retaining its path or environment. */
export const observeRepairPath = async (
  searchPath = process.env.PATH ?? ""
): Promise<RepairPathProbe> => {
  const command = "ast-grep";
  const resolved = Bun.which(command, { PATH: searchPath });
  if (resolved === null) {
    return { command, resolution: "missing" };
  }
  try {
    const entry = await lstat(resolved);
    return {
      command,
      resolution: entry.isSymbolicLink() ? "symlink" : "direct",
    };
  } catch {
    return { command, resolution: "unknown" };
  }
};

export const linkRepairTools = async (
  engines: string,
  astGrep: string,
  git: string
) => {
  const link = async (file: string, name: string) => {
    await symlink(
      await realpath(file),
      path.join(engines, process.platform === "win32" ? `${name}.exe` : name)
    );
  };
  await mkdir(engines);
  await Promise.all([
    link(astGrep, "ast-grep"),
    link(process.execPath, "bun"),
    link(git, "git"),
  ]);
};
