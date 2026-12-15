import { afterEach, expect, test } from "bun:test";
import {
  chmod,
  cp,
  lstat,
  mkdtemp,
  readdir,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { checkSkills } from "./check-skills";

const roots: string[] = [];
const source = ".skillset/plugins/ropes/skills/ropes/SKILL.md";
const output = "plugins/ropes/skills/ropes/SKILL.md";

const prepareHostBaseline = async (root: string): Promise<void> => {
  if (process.platform !== "win32") {
    return;
  }
  const cli = Bun.resolveSync("@skillset/cli/dist/cli.js", import.meta.dir);
  const child = Bun.spawn(
    [process.execPath, cli, "check", "--write", "--root", root],
    {
      cwd: root,
      env: {
        ...process.env,
        SKILLSET_INTERNAL_SUPPRESS_WORKSPACE_REGISTRATION: "1",
      },
      stderr: "pipe",
      stdout: "pipe",
    }
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `Could not prepare the host-native Skillset fixture:\n${stdout}${stderr}`
    );
  }
};

const fixture = async (): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-skills-test-"));
  roots.push(root);
  await Promise.all(
    [
      "skillset.yaml",
      "skillset.lock",
      ".skillset",
      "plugins",
      ".agents",
      ".claude-plugin",
    ].map((input) =>
      cp(path.join(import.meta.dir, "..", input), path.join(root, input), {
        recursive: true,
      })
    )
  );
  // Skillset 0.31 hashes source-tree relative paths with native separators.
  // Establish the disposable Windows baseline before exercising our wrapper;
  // committed generated state is still checked on Linux in the main gate.
  await prepareHostBaseline(root);
  return root;
};

const files = async (root: string): Promise<string[]> => {
  const entries = await readdir(root, { withFileTypes: true });
  const paths = await Promise.all(
    entries.map(async (entry) => {
      const target = path.join(root, entry.name);
      return entry.isDirectory() ? await files(target) : [target];
    })
  );
  return paths.flat();
};

const snapshot = async (paths: string[]) =>
  await Promise.all(
    paths.map(async (file) => {
      const entry = await lstat(file);
      return { bytes: await Bun.file(file).text(), mode: entry.mode };
    })
  );

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { force: true, recursive: true }))
  );
});

test.each([0o664, 0o674])(
  "checkout mode %s verifies without changing its bytes or permissions",
  async (mode) => {
    const root = await fixture();
    const paths = await files(root);
    await Promise.all(paths.map((file) => chmod(file, mode)));
    const before = await snapshot(paths);
    expect(await checkSkills(root)).toBe(0);
    const after = await snapshot(paths);
    expect(after).toEqual(before);
  }
);

test.each([source, output, "skillset.lock", "plugins/skillset.lock"])(
  "content drift in %s still fails",
  async (relative) => {
    const root = await fixture();
    const target = path.join(root, relative);
    const original = await Bun.file(target).text();
    const changed = relative.endsWith(".lock")
      ? original.replace(
          '"headerHash": "sha256:',
          '"headerHash": "sha256:changed'
        )
      : `${original}\nAdditional source or output content.\n`;
    await Bun.write(target, changed);
    expect(await checkSkills(root)).toBe(1);
  }
);

test.each([source, output])(
  "deleted source or output %s still fails",
  async (relative) => {
    const root = await fixture();
    await rm(path.join(root, relative));
    expect(await checkSkills(root)).toBe(1);
  }
);

test.each([source, output])(
  "an executable flip in %s remains visible",
  async (relative) => {
    const root = await fixture();
    const target = path.join(root, relative);
    if (process.platform === "win32") {
      const before = await lstat(target);
      await chmod(target, 0o755);
      const after = await lstat(target);
      // Windows chmod has no executable bit, so there is no executable-intent
      // change for Skillset to observe in this checkout.
      // eslint-disable-next-line no-bitwise -- compare the owner executable bit
      expect(after.mode & 0o100).toBe(before.mode & 0o100);
      return;
    }
    await chmod(target, 0o755);
    expect(await checkSkills(root)).toBe(1);
  }
);

test("symlinked namespaces and missing primary configuration fail", async () => {
  const root = await fixture();
  await symlink(
    path.join(root, "plugins"),
    path.join(root, ".agents", "local-notes")
  );
  expect(await checkSkills(root)).toBe(0);
  const namespace = path.join(root, ".agents");
  await rm(namespace, { force: true, recursive: true });
  await symlink(path.join(root, "plugins"), namespace);
  expect(checkSkills(root)).rejects.toThrow("refuses a symbolic link");
  await rm(path.join(root, "skillset.yaml"));
  expect(checkSkills(root)).rejects.toThrow("Missing required skillset.yaml");
});
