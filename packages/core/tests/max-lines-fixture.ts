import { mkdir, mkdtemp, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { runTestGit } from "./git-env.ts";

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const WORKSPACE_NODE_MODULES = path.join(WORKSPACE_ROOT, "node_modules");

export const linesOf = (count: number): string =>
  `${Array.from({ length: count }, (_, idx) => `export const v${idx} = ${idx};`).join("\n")}\n`;

export const maxLinesRepo = async ({
  ceilings,
  sources,
  skipTrivia = false,
}: {
  ceilings: Record<string, number>;
  sources: Record<string, string>;
  skipTrivia?: boolean;
}): Promise<string> => {
  const files = {
    ".ropes/baseline.json": `${JSON.stringify({ ceilings: { "max-lines": ceilings, version: 1 }, entries: {}, version: 0 }, null, 2)}\n`,
    "oxlint.config.ts": `import { defineConfig } from "oxlint";\n\nimport preset from "./.ropes/generated/oxlint.ts";\n\nexport default defineConfig({ extends: [preset], options: { typeAware: false } });\n`,
    "package.json": JSON.stringify(
      {
        devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
        name: "max-lines-fixture",
        private: true,
      },
      null,
      2
    ),
    "ropes.toml": `pilot = 0
include = ["src/**/*.ts"]

[lint]
enabled = true
preset = true

[format]
enabled = false

[markdown]
enabled = false

[tools.oxlint.rules]
"max-lines" = ["error", { max = 200${skipTrivia ? ", skipBlankLines = true, skipComments = true" : ""} }]
`,
    ...sources,
  };
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-max-lines-"));
  await symlink(WORKSPACE_NODE_MODULES, path.join(root, "node_modules"), "dir");
  await Bun.write(path.join(root, ".gitignore"), "node_modules/\n");
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const full = path.join(root, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await Bun.write(full, content);
    })
  );
  await runTestGit(root, "init", "-b", "main");
  await runTestGit(root, "add", ".");
  await runTestGit(root, "commit", "-m", "initial");
  return root;
};
