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

test("materialize extracts empty, binary, large, nested, and duplicate blobs via streamed batch cat-file", async () => {
  await withFixture(async ({ main }) => {
    const binary = new Uint8Array([0, 10, 255, 254, 13, 10, 65, 0, 10]);
    const large = "0123456789abcdef\n".repeat(12_000);
    await Bun.write(path.join(main.root, "empty.txt"), "");
    await Bun.write(path.join(main.root, "nested/dir/bin.dat"), binary);
    await Bun.write(path.join(main.root, "large.txt"), large);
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
      expect(await Bun.file(path.join(dest, "large.txt")).text()).toBe(large);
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

test("materialize rejects missing object IDs and drains before throwing", async () => {
  await withFixture(async ({ main }) => {
    const dest = await mkdtemp(path.join(tmpdir(), "ropes-materialize-err-"));
    try {
      const missing = "0".repeat(40);
      const failure = await materialize(
        main.root,
        [{ file: "missing.txt", object: missing }],
        dest
      ).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toContain("unexpected object header");
      expect(await Bun.file(path.join(dest, "missing.txt")).exists()).toBe(
        false
      );
    } finally {
      await rm(dest, { force: true, recursive: true });
    }
  });
});
