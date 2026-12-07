import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const inputs = [
  "skillset.yaml",
  "skillset.lock",
  ".skillset",
  "plugins",
  ".claude-plugin",
  ".agents/plugins",
];

const inspect = async (file: string) =>
  await lstat(file).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  });

const copyInput = async (
  source: string,
  destination: string
): Promise<void> => {
  const entry = await inspect(source);
  if (entry === undefined) {
    return;
  }
  if (entry.isSymbolicLink()) {
    throw new Error(`Skillset verification refuses a symbolic link: ${source}`);
  }
  if (entry.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const name of await readdir(source)) {
      // eslint-disable-next-line no-await-in-loop -- complete copies before cleanup can begin
      await copyInput(path.join(source, name), path.join(destination, name));
    }
    return;
  }
  if (!entry.isFile()) {
    throw new Error(`Skillset verification requires a regular file: ${source}`);
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(source, destination);
  // Git records executable intent, while checkout permissions also reflect umask.
  // eslint-disable-next-line no-bitwise -- inspect the owner executable bit preserved by Git
  await chmod(destination, (entry.mode & 0o100) === 0 ? 0o644 : 0o755);
};

export const checkSkills = async (root: string): Promise<number> => {
  if (!(await Bun.file(path.join(root, "skillset.yaml")).exists())) {
    throw new Error(`Missing required skillset.yaml in ${root}`);
  }
  const namespace = await inspect(path.join(root, ".agents"));
  if (namespace !== undefined && !namespace.isDirectory()) {
    throw new Error(
      "Skillset verification refuses a symbolic link or file at .agents"
    );
  }
  const snapshot = await mkdtemp(path.join(tmpdir(), "ropes-skills-check-"));
  try {
    for (const input of inputs) {
      // eslint-disable-next-line no-await-in-loop -- stop staging before removing a failed snapshot
      await copyInput(path.join(root, input), path.join(snapshot, input));
    }
    const cli = Bun.resolveSync("@skillset/cli/dist/cli.js", import.meta.dir);
    const child = Bun.spawn(
      [process.execPath, cli, "check", "--root", snapshot],
      {
        cwd: snapshot,
        // A disposable verification copy must never enter the user workspace index.
        env: {
          ...process.env,
          SKILLSET_INTERNAL_SUPPRESS_WORKSPACE_REGISTRATION: "1",
        },
        stderr: "inherit",
        stdout: "inherit",
      }
    );
    return await child.exited;
  } finally {
    await rm(snapshot, { force: true, recursive: true });
  }
};

if (import.meta.main) {
  process.exitCode = await checkSkills(path.join(import.meta.dir, ".."));
}
