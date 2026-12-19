import { test } from "bun:test";
import path from "node:path";

import { adaptersFor } from "../src/adapters/registry.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";
import type { Checkout } from "./acceptance-repo.ts";

export const config = `pilot = 0
[markdown]
enabled = false
preset = false
[toml]
enabled = false
[typescript]
enabled = true
projects = ["tsconfig.json"]
required_inputs = ["dist/generated.d.ts"]
`;
export const deps = { adapters: adaptersFor };
export const project = {
  compilerOptions: {
    module: "ESNext",
    moduleResolution: "Bundler",
    noEmit: true,
    resolveJsonModule: true,
    strict: true,
    types: [],
  },
  include: ["packages/app/src/*.ts", "dist/*.d.ts", "tracked.d.ts"],
};
export const members = [
  "data.json",
  "dist/generated.d.ts",
  "lib/imported.ts",
  "packages/app/src/app.ts",
  "tracked.d.ts",
];

export const write = (root: string, name: string, text: string) =>
  Bun.write(path.join(root, name), text);

export const projectTest = (
  title: string,
  body: (checkout: Checkout) => Promise<void>,
  tools = ["bun", "git"]
) => {
  const missing = tools.filter((tool) => Bun.which(tool) === null);
  test.skipIf(missing.length > 0)(
    missing.length === 0 ? title : `${title} (requires ${missing.join(", ")})`,
    async () => {
      await withFixture(async ({ main }) => {
        const { root } = main;
        await Promise.all([
          write(root, ".gitignore", "dist/\nnode_modules/\n"),
          write(
            root,
            ".gitattributes",
            "tracked.d.ts linguist-generated=true\n"
          ),
          write(root, "ropes.toml", config),
          write(
            root,
            "package.json",
            JSON.stringify({ scripts: { check: "exit 79" } })
          ),
          write(root, "tsconfig.json", JSON.stringify(project)),
          write(root, "data.json", '{"label":"value"}'),
          write(
            root,
            "lib/imported.ts",
            'export { default as data } from "../data.json";\n'
          ),
          write(
            root,
            "unrelated.ts",
            'const deliberatelyOutside: number = "bad";\n'
          ),
          write(root, "tracked.d.ts", "declare const tracked: string;\n"),
          write(
            root,
            "dist/generated.d.ts",
            "declare const emitted: string;\n"
          ),
          write(
            root,
            "packages/app/src/app.ts",
            'import { data } from "../../../lib/imported";\nexport const names: string[] = [data.label, emitted, tracked];\n'
          ),
        ]);
        await fixtureGit(root, "add", "--all");
        await body(main);
      });
    },
    30_000
  );
};
