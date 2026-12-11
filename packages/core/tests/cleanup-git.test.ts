import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { gitText, treeEntries } from "../src/commands/cleanup/git.ts";
import { materialize } from "../src/commands/cleanup/materialize.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";

test("immutable cleanup reads reject unsupported path encodings and aliases", async () => {
  await withFixture(async ({ main }) => {
    await Bun.write(
      path.join(main.root, "back\\slash.txt"),
      "ambiguous path\n"
    );
    await fixtureGit(main.root, "add", "--all");
    await fixtureGit(
      main.root,
      "commit",
      "--quiet",
      "--message",
      "backslash path"
    );
    const refusal = await treeEntries(main.root, "HEAD").catch(String);
    expect(refusal).toContain("Unsupported snapshot entry");
    await fixtureGit(main.root, "rm", "back\\slash.txt");
    const blob = await gitText(main.root, "rev-parse", "HEAD:README.md");
    const child = Bun.spawn(["git", "-C", main.root, "mktree", "-z"], {
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))
      ),
      stderr: "pipe",
      stdin: "pipe",
      stdout: "pipe",
    });
    await child.stdin.write(
      Buffer.concat([
        Buffer.from(`100644 blob ${blob.trim()}\t`),
        Buffer.from([255, 0]),
      ])
    );
    await child.stdin.end();
    const tree = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    const rejected = await treeEntries(main.root, tree.trim()).catch(
      (error: unknown) => error
    );
    expect(rejected).toBeInstanceOf(Error);
  });
});

test("materialize extracts empty, binary, nested, and duplicate blobs via batch cat-file", async () => {
  await withFixture(async ({ main }) => {
    const binary = new Uint8Array([0, 10, 255, 254, 13, 10, 65, 0, 10]);
    await Bun.write(path.join(main.root, "empty.txt"), "");
    await Bun.write(path.join(main.root, "nested/dir/bin.dat"), binary);
    await Bun.write(path.join(main.root, "dup-a.txt"), "same content\n");
    await Bun.write(path.join(main.root, "dup-b.txt"), "same content\n");
    await fixtureGit(main.root, "add", "--all");
    await fixtureGit(main.root, "commit", "--quiet", "--message", "batch test");
    const entries = await treeEntries(main.root, "HEAD");
    const dest = await mkdtemp(path.join(tmpdir(), "ropes-materialize-"));
    try {
      await materialize(main.root, entries, dest);
      expect(await Bun.file(path.join(dest, "empty.txt")).bytes()).toEqual(
        new Uint8Array()
      );
      expect(
        await Bun.file(path.join(dest, "nested/dir/bin.dat")).bytes()
      ).toEqual(binary);
      expect(await Bun.file(path.join(dest, "dup-a.txt")).text()).toBe(
        "same content\n"
      );
      expect(await Bun.file(path.join(dest, "dup-b.txt")).text()).toBe(
        "same content\n"
      );
    } finally {
      await rm(dest, { force: true, recursive: true });
    }
  });
});
