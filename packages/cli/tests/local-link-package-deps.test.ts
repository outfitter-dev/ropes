import { expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

import {
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";
import { CONFIG } from "./local-links-fixture.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);

test("a preview reports a link to a file a package's dependency lacks, as a check does", async () => {
  if (Bun.which("lychee") === null) {
    console.warn(
      "skipped: lychee is not on PATH, so the dependency link proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), CONFIG);
    await Bun.write(path.join(main.root, ".gitignore"), "node_modules\n");
    await Bun.write(
      path.join(main.root, "packages/app/node_modules/widget/package.json"),
      "{}\n"
    );
    const name = "packages/app/README.md";
    await Bun.write(
      path.join(main.root, name),
      "# App\n\n[Widget](node_modules/widget/README.md)\n"
    );
    const checked = await runEntry(ROPE, ["check", name, "--json"], main.root);
    const preview = await runEntry(
      ROPE,
      ["fix", name, "--dry-run", "--json"],
      main.root
    );
    expect(checked.exitCode).toBe(1);
    expect(preview.exitCode).toBe(1);
    const found = (run: typeof checked) =>
      JSON.stringify(json(run)).includes("node_modules/widget/README.md");
    expect(found(checked)).toBe(true);
    expect(found(preview)).toBe(true);
  });
});

test("a preview reports the same link when the dependency is itself a link", async () => {
  if (Bun.which("lychee") === null) {
    console.warn(
      "skipped: lychee is not on PATH, so the dependency link proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), CONFIG);
    await Bun.write(path.join(main.root, ".gitignore"), "node_modules\n");
    await Bun.write(
      path.join(main.root, "packages/widget/package.json"),
      "{}\n"
    );
    await mkdir(path.join(main.root, "packages/app/node_modules"), {
      recursive: true,
    });
    await symlink(
      "../../widget",
      path.join(main.root, "packages/app/node_modules/widget")
    );
    const name = "packages/app/README.md";
    await Bun.write(
      path.join(main.root, name),
      "# App\n\n[Widget](node_modules/widget/README.md)\n"
    );
    const checked = await runEntry(ROPE, ["check", name, "--json"], main.root);
    const preview = await runEntry(
      ROPE,
      ["fix", name, "--dry-run", "--json"],
      main.root
    );
    expect(checked.exitCode).toBe(1);
    expect(preview.exitCode).toBe(1);
    const found = (run: typeof checked) =>
      JSON.stringify(json(run)).includes("node_modules/widget/README.md");
    expect(found(checked)).toBe(true);
    expect(found(preview)).toBe(true);
  });
});
