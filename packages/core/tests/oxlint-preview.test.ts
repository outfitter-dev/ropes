import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { previewInputs } from "../src/adapters/oxlint/preview.ts";

test("preview follows literal local imports without executing plugin code", async () => {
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
    await symlink("../../external.mjs", path.join(root, "lint/outside.mjs"));
    await symlink("../.git/ignored.mjs", path.join(root, "lint/metadata.mjs"));
    await symlink(
      "../node_modules/pkg/index.mjs",
      path.join(root, "lint/install.mjs")
    );
    await symlink("unrelated.mjs", path.join(root, "lint/link.mjs"));
    const helper = path.join("lint", "lib", "rule.mjs");
    const shared = path.join("lint", "shared.cjs");
    await Bun.write(
      path.join(root, first),
      'throw new Error("do not evaluate"); import "./lib/rule.mjs";'
    );
    await Bun.write(
      path.join(root, helper),
      [
        'export { default } from "../shared.cjs";',
        'import "../../../external.mjs";',
        'import "../../.git/ignored.mjs";',
        'import "../../node_modules/pkg/index.mjs";',
        'import "../../alias/unrelated.mjs";',
        'import "../outside.mjs";',
        'import "../metadata.mjs";',
        'import "../install.mjs";',
        'import path from "node:path";',
        'import("./" + path.basename("link.mjs"));',
      ].join("\n")
    );
    await Bun.write(
      path.join(root, shared),
      'require("./first.mjs"); require("./values.json");'
    );
    const values = path.join("lint", "values.json");
    await Bun.write(path.join(root, values), "{}");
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
      { path: helper, source: path.join(root, helper) },
      { path: shared, source: path.join(root, shared) },
      { path: values, source: path.join(root, values) },
    ]);

    // A config may contain arbitrary code. Discovery never imports it.
    await Bun.write(config, `throw new Error("do not evaluate");\n${text}`);
    expect(await previewInputs(input)).toEqual([]);
  } finally {
    await rm(parent, { force: true, recursive: true });
  }
});
