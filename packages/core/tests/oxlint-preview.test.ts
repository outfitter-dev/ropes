import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { previewInputs } from "../src/adapters/oxlint/preview.ts";

test("preview discovers only direct files named by static local plugin settings", async () => {
  const parent = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-plugins-"))
  );
  const root = path.join(parent, "repo");
  try {
    const config = path.join(root, "oxlint.config.ts");
    const first = path.join("lint", "first.mjs");
    const second = path.join("lint", "second.mjs");
    for (const file of [
      first,
      second,
      "lint/unrelated.mjs",
      "node_modules/pkg/index.mjs",
      ".git/ignored.mjs",
      "../external.mjs",
    ]) {
      await Bun.write(path.join(root, file), "export default {};\n");
    }
    await symlink(path.join(root, "lint"), path.join(root, "alias"), "dir");
    const text = `import preset from "./.ropes/generated/oxlint.ts";
export default {
  ...preset,
  jsPlugins: [
    "./lint/first.mjs", "pkg", "./node_modules/pkg/index.mjs", "./.git/ignored.mjs",
    "./lint", "./missing.mjs", "../external.mjs", "./alias/unrelated.mjs"
  ],
  overrides: [{
    files: ["*.ts"],
    jsPlugins: ["./lint/first.mjs", { name: "two", specifier: "./lint/second.mjs" }]
  }]
};`;
    const input = { package: ".", paths: ["lib.ts"], root };
    await Bun.write(config, text);
    expect(await previewInputs(input)).toEqual([
      { path: first, source: path.join(root, first) },
      { path: second, source: path.join(root, second) },
    ]);

    // A config may contain arbitrary code. Discovery never imports it.
    await Bun.write(config, `throw new Error("do not evaluate");\n${text}`);
    expect(await previewInputs(input)).toEqual([]);
  } finally {
    await rm(parent, { force: true, recursive: true });
  }
});
