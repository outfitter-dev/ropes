import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseResult } from "@ropes/core";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

const runCli = async (
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>
): Promise<{
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}> => {
  const proc = Bun.spawn([process.execPath, CLI, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stderr, stdout };
};

const initRepo = async (
  root: string,
  files: Readonly<Record<string, string>>
) => {
  await mkdir(root, { recursive: true });
  await Promise.all(
    Object.entries(files).map(async ([rel, text]) => {
      const full = path.join(root, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await Bun.write(full, text);
    })
  );
  const git = (args: readonly string[]) =>
    Bun.spawnSync(["git", "-C", root, ...args], {
      env: {
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_AUTHOR_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        PATH: process.env.PATH,
      },
    });
  git(["init", "--quiet"]);
  git(["add", "."]);
  git(["commit", "--quiet", "-m", "init"]);
};

test("rope check persists out-of-tree, rope inspect queries it, and --jq preserves exit codes 0/1/2", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "ropes-inspect-cli-"));
  try {
    const state = path.join(scratch, "state");
    const repo = path.join(scratch, "repo");
    await initRepo(repo, {
      "notes.txt": "clean line\n",
      "ropes.toml": [
        "pilot = 0",
        'include = ["notes.txt"]',
        "[editor]",
        "check = true",
        "final_newline = true",
        "",
      ].join("\n"),
    });

    const clean = await runCli(["check", "notes.txt", "--jq", "false"], repo, {
      ROPES_STATE_HOME: state,
    });
    expect(clean.exitCode).toBe(0);
    expect(clean.stdout.trim()).toBe("false");

    await Bun.write(path.join(repo, "notes.txt"), "missing newline");
    const finding = await runCli(
      ["check", "notes.txt", "--jq", '.steps | map(select(.status == "none"))'],
      repo,
      { ROPES_STATE_HOME: state }
    );
    expect(finding.exitCode).toBe(1);
    expect(finding.stdout.trim()).toBe("[]");

    const inspected = await runCli(
      ["inspect", "latest", "--file", "notes.txt", "--jq", ".counts.findings"],
      repo,
      { ROPES_STATE_HOME: state }
    );
    expect(inspected.exitCode).toBe(0);
    expect(inspected.stdout.trim()).toBe("1");

    const listed = await runCli(
      ["inspect", "--list", "--jq", ".runs | length"],
      repo,
      { ROPES_STATE_HOME: state }
    );
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout.trim()).toBe("2");

    const badFilter = await runCli(["check", "--jq", ".["], repo, {
      ROPES_STATE_HOME: state,
    });
    expect(badFilter.exitCode).toBe(2);
    expect(badFilter.stderr).toContain("--jq");

    await Bun.write(
      path.join(repo, "ropes.toml"),
      [
        "pilot = 0",
        'include = ["notes.txt", "README.md"]',
        "[markdown]",
        "enabled = true",
        "",
      ].join("\n")
    );
    await Bun.write(path.join(repo, "README.md"), "# Hi\n");
    const incomplete = await runCli(
      ["check", "README.md", "--jq", "false"],
      repo,
      {
        PATH: "/nonexistent-bin-dir",
        ROPES_STATE_HOME: state,
      }
    );
    expect(incomplete.exitCode).toBe(2);
    expect(incomplete.stdout.trim()).toBe("false");

    await Bun.write(
      path.join(repo, "ropes.toml"),
      [
        "pilot = 0",
        'include = ["notes.txt"]',
        "[editor]",
        "check = true",
        "final_newline = true",
        "",
      ].join("\n")
    );

    const blockedHome = path.join(scratch, "blocked");
    await mkdir(blockedHome, { recursive: true });
    await chmod(blockedHome, 0o555);
    try {
      const unwritable = await runCli(["check", "notes.txt", "--json"], repo, {
        HOME: blockedHome,
        ROPES_STATE_HOME: "",
        XDG_STATE_HOME: "",
      });
      expect(unwritable.exitCode).toBe(1);
      const parsed = parseResult(JSON.parse(unwritable.stdout));
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value.outcome).toBe("findings");
        expect(parsed.value.notices?.join("\n")).toContain(
          "Run report was not saved:"
        );
      }
    } finally {
      await chmod(blockedHome, 0o755);
    }
  } finally {
    await rm(scratch, { force: true, recursive: true });
  }
});
