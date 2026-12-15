import { expect, test } from "bun:test";
import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runEntry, withFixture } from "../../core/tests/acceptance-repo.ts";
import {
  CONFIG,
  localLinkTestSupport,
  requireLocalLinkEngine,
} from "./local-links-fixture.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);

test("local link test support follows the adapter's platform descriptor", () => {
  expect(localLinkTestSupport("darwin", true)).toEqual({ ready: true });
  expect(localLinkTestSupport("linux", true)).toEqual({ ready: true });
  expect(localLinkTestSupport("win32", true)).toEqual({
    ready: false,
    reason: "lychee does not run on win32",
  });
  expect(localLinkTestSupport("darwin", false)).toEqual({
    ready: false,
    reason: "lychee is not on PATH",
  });
});

test("a preview never extracts links with an incompatible engine", async () => {
  const support = localLinkTestSupport(process.platform, true);
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), CONFIG);
    await Bun.write(path.join(main.root, "index.md"), "# Index\n\nText.\n");
    const tools = path.join(main.root, "tools");
    const marker = path.join(main.root, "extracted");
    await mkdir(tools);
    const engine = path.join(tools, "lychee");
    await Bun.write(
      engine,
      `#!/bin/sh\nif [ "$1" = "--version" ]; then printf 'lychee 9.9.9\\n'; exit 0; fi\nprintf called > '${marker}'\nexit 1\n`
    );
    await chmod(engine, 0o755);
    const ran = await runEntry(
      ROPE,
      ["fix", "index.md", "--dry-run", "--json"],
      main.root,
      tools
    );
    expect(ran.exitCode).toBe(2);
    expect(ran.stdout).toContain(support.reason ?? "does not satisfy 0.24.2");
    expect(await Bun.file(marker).exists()).toBe(false);
  });
});

test("preview snapshots use the plan's accepted newer version and strictness", async () => {
  if (!requireLocalLinkEngine("version parity was not checked")) {
    return;
  }
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), CONFIG);
    await Bun.write(
      path.join(main.root, "mise.toml"),
      '[tools]\nlychee = "0.24.1"\n'
    );
    await Bun.write(path.join(main.root, ".gitignore"), "generated/\n");
    await Bun.write(path.join(main.root, "generated/guide.md"), "# Guide\n");
    await Bun.write(
      path.join(main.root, "index.md"),
      "# Index\n\n[Guide](generated/guide.md#guide)\n"
    );
    for (const args of [
      ["fix", "index.md", "--json"],
      ["fix", "index.md", "--dry-run", "--json"],
      ["fix", "index.md", "--dry-run", "--strict", "--json"],
    ]) {
      const child = Bun.spawn(
        [process.execPath, fileURLToPath(ROPE), ...args],
        {
          cwd: main.root,
          env: { ...process.env, CI: "false" },
          stderr: "pipe",
          stdout: "pipe",
        }
      );
      // The real write precedes its preview; strictness is checked last.
      const [code, stdout] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(code).toBe(args.includes("--strict") ? 2 : 0);
      expect(stdout).not.toContain("File not found");
    }
    await Bun.write(
      path.join(main.root, "mise.toml"),
      '[tools]\nlychee = "0.24.3"\n'
    );
    const old = await runEntry(
      ROPE,
      ["fix", "index.md", "--dry-run", "--json"],
      main.root
    );
    expect(old.exitCode).toBe(2);
    expect(old.stdout).toContain("does not satisfy 0.24.3");
    expect(old.stdout).not.toContain("File not found");
  });
});

test("an absent preview engine remains incomplete without attempting extraction", async () => {
  const expectedReason =
    localLinkTestSupport(process.platform, false).reason ??
    "lychee is not on PATH";
  await withFixture(async ({ main, emptyPath }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), CONFIG);
    await Bun.write(path.join(main.root, "index.md"), "# Index\n\nText.\n");
    const ran = await runEntry(
      ROPE,
      ["fix", "index.md", "--dry-run", "--json"],
      main.root,
      emptyPath
    );
    expect(ran.exitCode).toBe(2);
    expect(ran.stdout).toContain(expectedReason);
    expect(ran.stderr).not.toContain("inputs for");
  });
});
