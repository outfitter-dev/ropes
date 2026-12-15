import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fixtureGit } from "./acceptance-repo.ts";
import { fakeCommand } from "./fake-command.ts";

const CLI = new URL("../../cli/src/cli.ts", import.meta.url);

export const inRepo = async (
  body: (root: string, bin: string) => Promise<void>
): Promise<void> => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "taplo-report-"))
  );
  const bin = path.join(root, "bin");
  try {
    await mkdir(bin);
    await Bun.write(path.join(root, "a.toml"), "a = 1\n");
    await Bun.write(path.join(root, "ropes.toml"), "pilot = 0\n");
    await fixtureGit(root, "init", "--quiet");
    await fixtureGit(root, "add", "a.toml", "ropes.toml");
    await fixtureGit(root, "commit", "--quiet", "--message", "fixture");
    await body(root, bin);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

export const fakeTaplo = async (bin: string, stderr: string, code: number) => {
  const file = path.join(bin, "taplo");
  const command = path.resolve(
    process.platform === "win32" ? `${file}.cmd` : file
  );
  await Bun.write(`${command}.stderr`, stderr);
  return await fakeCommand(
    file,
    `if (Bun.argv[2] === "--version") {
  console.log("taplo 0.10.0");
  process.exit(0);
}
await Bun.write(${JSON.stringify(`${command}.filter`)}, Bun.env.RUST_LOG ?? "");
await Bun.write(Bun.stderr, await Bun.file(${JSON.stringify(`${command}.stderr`)}).text());
process.exit(${code});
`
  );
};

export const check = async (
  root: string,
  searchPath: string,
  json = true,
  cli = CLI
) => {
  const child = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(cli),
      "check",
      "a.toml",
      ...(json ? ["--json"] : []),
    ],
    {
      cwd: root,
      env: { ...Bun.env, PATH: searchPath, RUST_LOG: "error" },
      stderr: "pipe",
      stdout: "pipe",
    }
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stderr, stdout };
};
