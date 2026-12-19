import { expect } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

import { runCheck } from "../src/commands/check.ts";
import { runFix } from "../src/commands/fix.ts";
import { fixtureGit } from "./acceptance-repo.ts";
import {
  deps,
  project,
  projectTest,
  write,
} from "./bun-check-project-fixture.ts";

projectTest(
  "a project preview uses its installed declarations and preserves the checkout",
  async ({ root, files }) => {
    await write(
      root,
      "packages/local/index.d.ts",
      "export declare const local: string;\n"
    );
    await write(
      root,
      "packages/local/package.json",
      '{"name":"@app/local","types":"index.d.ts"}'
    );
    const scope = path.join(root, "node_modules/@app");
    await mkdir(scope, { recursive: true });
    await symlink(
      path.join(root, "packages/local"),
      path.join(scope, "local"),
      "junction"
    );
    await write(
      root,
      "node_modules/example/index.d.ts",
      "export declare const value: string;\n"
    );
    await write(
      root,
      "node_modules/example/package.json",
      '{"name":"example","types":"index.d.ts"}'
    );
    await write(
      root,
      "lib/imported.ts",
      'export { default as data } from "../data.json";\nexport { value } from "example";\nexport { local } from "@app/local";\n'
    );
    const before = await files();
    const actual = await runCheck({ cwd: root, paths: [] }, deps);
    expect(actual.ok && actual.value.outcome).toBe("clean");
    const preview = await runFix({ cwd: root, dryRun: true, paths: [] }, deps);
    expect(preview.ok && preview.value.result.outcome).toBe("clean");
    expect(preview.ok && preview.value.changed).toEqual([]);
    expect(await files()).toEqual(before);
  }
);

projectTest(
  "a tracked declaration shares the preview with installed packages under the same scope",
  async ({ root, files }) => {
    const local = "node_modules/@app/local/index.d.ts";
    await write(root, local, "export declare const value: string;\n");
    await fixtureGit(root, "add", "--force", local);
    await write(
      root,
      "node_modules/@app/local/package.json",
      '{"name":"@app/local","types":"index.d.ts"}'
    );
    await write(
      root,
      "node_modules/@app/external/index.d.ts",
      "export declare const installed: string;\n"
    );
    await write(
      root,
      "node_modules/@app/external/package.json",
      '{"name":"@app/external","types":"index.d.ts"}'
    );
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({ ...project, include: [...project.include, local] })
    );
    await write(
      root,
      "lib/imported.ts",
      'export { default as data } from "../data.json";\nexport { installed } from "@app/external";\nexport { value } from "@app/local";\n'
    );
    const before = await files();
    const checked = await runCheck({ cwd: root, paths: [] }, deps);
    expect(checked.ok && checked.value.outcome).toBe("clean");
    expect(checked.ok && checked.value.plan.batches[0]?.paths).toContain(local);
    const preview = await runFix({ cwd: root, dryRun: true, paths: [] }, deps);
    expect(preview.ok && preview.value.result.outcome).toBe("clean");
    expect(preview.ok && preview.value.result.plan.batches).toEqual(
      checked.ok && checked.value.plan.batches
    );
    expect(await files()).toEqual(before);
  }
);
