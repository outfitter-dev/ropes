import { test } from "bun:test";
import path from "node:path";

import { adaptersFor } from "../src/adapters/registry.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";

export const deps = { adapters: adaptersFor };
export const CORE = "packages/core/tsconfig.json";
export const STORE = "packages/store/tsconfig.json";
export const SHARED = "shared/model.ts";

export const configFor = (projects: readonly string[], extra = "") => `pilot = 0
[markdown]
enabled = false
preset = false
[toml]
enabled = false
[typescript]
enabled = true
projects = ${JSON.stringify(projects)}
${extra}`;

export const compiler = (strictOverride: boolean, include: readonly string[]) =>
  JSON.stringify({
    compilerOptions: {
      noEmit: true,
      noImplicitOverride: strictOverride,
      strict: true,
      types: [],
    },
    include,
  });

export const base = "export class Base {\n  run(): void {}\n}\n";
export const clean =
  'import { Base } from "./base";\nexport class Model extends Base {\n  override run(): void {}\n}\n';
// Only a project with noImplicitOverride reports TS4114.
export const missingOverride =
  'import { Base } from "./base";\nexport class Model extends Base {\n  run(): void {}\n}\n';
// Every project reports TS2322.
export const wrongType = `${clean}export const count: number = "many";\n`;

export const write = (root: string, name: string, text: string) =>
  Bun.write(path.join(root, name), text);

/**
 * Two independent compiler configs share one source. Core requires an
 * explicit override and Store does not, as in the Trails evidence for
 * ROPE-237.
 */
export const projectsTest = (
  title: string,
  body: (root: string) => Promise<void>,
  // A fake engine written as a shell script cannot run on Windows.
  needs: { readonly shellScript?: boolean } = {}
) => {
  const missing = [
    ...["bun", "git"].filter((tool) => Bun.which(tool) === null),
    ...(needs.shellScript === true && process.platform === "win32"
      ? ["a POSIX shell for the fake engine"]
      : []),
  ];
  test.skipIf(missing.length > 0)(
    missing.length === 0 ? title : `${title} (requires ${missing.join(", ")})`,
    async () => {
      await withFixture(async ({ main: { root } }) => {
        await Promise.all([
          write(root, ".gitignore", "node_modules/\n"),
          write(root, "ropes.toml", configFor([CORE, STORE])),
          write(root, "package.json", JSON.stringify({ private: true })),
          write(root, CORE, compiler(true, ["../../shared/*.ts", "src/*.ts"])),
          write(root, STORE, compiler(false, ["../../shared/*.ts"])),
          write(root, "shared/base.ts", base),
          write(root, SHARED, clean),
          write(root, "packages/core/src/core.ts", "export const core = 1;\n"),
        ]);
        await fixtureGit(root, "add", "--all");
        await body(root);
      });
    },
    30_000
  );
};
