import { expect } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

import { runDoctor } from "../src/commands/doctor.ts";
import { prepare } from "../src/commands/prepare.ts";
import { previewProjects } from "../src/commands/project-inputs.ts";
import {
  config,
  deps,
  project,
  projectTest,
  write,
} from "./bun-check-project-fixture.ts";

projectTest(
  "a setup repair previews baseline upkeep with ignored project declarations",
  async ({ root, files }) => {
    await write(
      root,
      "ropes.toml",
      config.replace("[typescript]", "[typescript]\npreset = true")
    );
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({
        ...project,
        extends: "./.ropes/generated/presets/tsconfig.json",
      })
    );
    await write(
      root,
      ".ropes/baseline.json",
      JSON.stringify({ entries: {}, version: 0 })
    );
    await write(
      root,
      "packages/local/package.json",
      '{"name":"local","types":"index.d.ts"}'
    );
    await write(
      root,
      "packages/local/index.d.ts",
      "export declare const value: string;\n"
    );
    await mkdir(path.join(root, "node_modules"), { recursive: true });
    await symlink(
      path.join(root, "packages/local"),
      path.join(root, "node_modules/local"),
      "junction"
    );
    await write(
      root,
      "lib/imported.ts",
      'export { default as data } from "../data.json";\nexport { value } from "local";\n'
    );
    const before = await files();
    const request = { cwd: root, fix: true, paths: [] };
    const preview = await runDoctor({ ...request, dryRun: true }, deps);
    expect(await files()).toEqual(before);
    expect(preview.ok && preview.value.changed).toContain(
      ".ropes/generated/presets/tsconfig.json"
    );
    expect(preview.ok && preview.value.baseline).toMatchObject({
      checked: true,
      incomplete: false,
    });
    const fixed = await runDoctor(request, deps);
    expect(fixed.ok && fixed.value.baseline).toEqual(
      preview.ok && preview.value.baseline
    );
    expect(fixed.ok && fixed.value.changed).toEqual(
      preview.ok && preview.value.changed
    );
  }
);

projectTest(
  "repair snapshots include ignored compiler inputs discovered through a glob before the preset exists",
  async ({ root }) => {
    await write(
      root,
      "ropes.toml",
      config.replace(
        'required_inputs = ["dist/generated.d.ts"]',
        "preset = true"
      )
    );
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({
        ...project,
        extends: "./.ropes/generated/presets/tsconfig.json",
      })
    );
    await write(root, "dist/unrelated.txt", "Do not copy a directory.");
    const checks = await prepare({ cwd: root, paths: [] }, deps);
    if (!checks.ok) {
      throw new Error(checks.error);
    }
    const preview = await previewProjects(checks.value);
    expect(preview.files.has("dist/generated.d.ts")).toBe(true);
    expect(preview.files.has("dist/unrelated.txt")).toBe(false);
  }
);

projectTest(
  "the repaired preview still reports a genuinely missing prerequisite",
  async ({ root, files }) => {
    await write(
      root,
      "ropes.toml",
      config
        .replace("preset = false", "preset = true")
        .replace("dist/generated.d.ts", "dist/missing.d.ts")
    );
    await write(
      root,
      ".ropes/baseline.json",
      JSON.stringify({ entries: {}, version: 0 })
    );
    const before = await files();
    const preview = await runDoctor(
      { cwd: root, dryRun: true, fix: true, paths: [] },
      deps
    );
    expect(await files()).toEqual(before);
    expect(preview.ok && preview.value.baseline?.checked).toBe(false);
    expect(preview.ok && preview.value.baseline?.problem).toContain(
      "dist/missing.d.ts"
    );
  }
);

projectTest(
  "doctor resolves complete project plans to probe Bun and report project failures",
  async ({ root }) => {
    await write(
      root,
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: { noEmit: true, strict: true, types: [] },
        include: ["dist/*.d.ts"],
      })
    );
    await write(
      root,
      "ropes.toml",
      config.replace(
        "pilot = 0\n",
        'pilot = 0\nexclude = ["packages/**", "lib/**", "tracked.d.ts", "unrelated.ts"]\n'
      )
    );
    const healthy = await runDoctor({ cwd: root, paths: [] }, deps);
    if (!healthy.ok) {
      throw new Error(healthy.error);
    }
    expect(healthy.value.tools.map((tool) => tool.tool)).toContain("bun");

    await write(
      root,
      "ropes.toml",
      config.replace("dist/generated.d.ts", "dist/missing.d.ts")
    );
    const missing = await runDoctor({ cwd: root, paths: [] }, deps);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toContain("dist/missing.d.ts");
    }
  }
);
