import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { runTestGit, testGitEnv } from "./git-env.ts";

const cli = path.resolve(import.meta.dir, "../../cli/src/cli.ts");

test("guarded checks and fixes refuse split staging before touching any selected file", async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "rope-staged-"));
  const git = (...args: string[]) => runTestGit(cwd, ...args);
  const run = async (...args: string[]) => {
    const proc = Bun.spawn(["bun", cli, ...args, "--require-staged"], {
      cwd,
      env: testGitEnv(),
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, output: stdout + stderr };
  };
  const exit = async (...args: string[]) => {
    const { code } = await run(...args);
    return code;
  };
  const note = path.join(cwd, "a b.md");
  const other = path.join(cwd, "other.md");
  const index = () => readFile(path.join(cwd, ".git/index"));
  try {
    await git("init");
    await Bun.write(
      path.join(cwd, "ropes.toml"),
      "pilot = 0\n[markdown]\npreset = false\n"
    );
    await Bun.write(note, "# Start\n");
    await git("add", ".");
    await git("commit", "-m", "initial");
    await Bun.write(note, "# Bad   \n");
    await Bun.write(other, "# Also bad   \n");
    await git("add", ".");
    const before = await index();
    await Bun.write(note, "# Good\n");
    for (const args of [
      ["check", "--changes=staged"],
      ["fix", "other.md", "a b.md"],
    ]) {
      const result = await run(...args);
      expect(result.code).toBe(2);
      expect(result.output).toContain("a b.md");
    }
    expect(await Bun.file(other).text()).toBe("# Also bad   \n");
    expect(await Bun.file(note).text()).toBe("# Good\n");
    expect(await index()).toEqual(before);
    expect(await exit("explain", "other.md")).toBe(0);
    await git("add", "a b.md");
    await Bun.write(note, "# Dirty   \n");
    expect(await exit("check", "a b.md")).toBe(2);
    await unlink(note);
    expect(await exit("check", "--changes=staged")).toBe(2);
    await symlink("other.md", note);
    expect(await exit("fix", "a b.md")).toBe(2);
    expect(await Bun.file(other).text()).toBe("# Also bad   \n");
    await unlink(note);
    await git("add", "-u");
    expect(await exit("explain", "--changes=staged")).toBe(0);
    expect(await exit("explain", "ropes.toml")).toBe(2);
    expect(await exit("check")).toBe(2);
  } finally {
    await rm(cwd, { force: true, recursive: true });
  }
});
