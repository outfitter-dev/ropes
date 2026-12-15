import path from "node:path";

export interface LocalBin {
  readonly available: boolean;
  readonly command: string;
  readonly reason: string;
}

/** Resolves only a workspace-installed executable, including Windows shims. */
export const localBin = (workspaceRoot: string, name: string): LocalBin => {
  const directory = path.join(workspaceRoot, "node_modules", ".bin");
  const command = Bun.which(name, { PATH: directory });
  return command === null
    ? {
        available: false,
        command: "",
        reason: `skipped: pinned ${name} is not installed in ${directory}`,
      }
    : { available: true, command, reason: "" };
};
