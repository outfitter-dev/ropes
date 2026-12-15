import { expect, test } from "bun:test";
import path from "node:path";

import { adaptersFor } from "../src/adapters/registry.ts";
import {
  PRESET_PATH,
  ROOT_PATH,
  tsconfigPreset,
} from "../src/adapters/tsconfig/preset.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";
import { snapshot } from "./repo-bench.ts";

const commands = createCommands({
  adapters: () =>
    adaptersFor({}).filter(
      (a) =>
        a.descriptor.id === "bun-check" || a.descriptor.id === "tsconfig-preset"
    ),
});
const config = `pilot = 0
exclude = ["node_modules/**"]
[typescript]
enabled = true
preset = false
`;
const project = (files: string[]) =>
  JSON.stringify({ compilerOptions: { noEmit: true, types: [] }, files });
const check = async (root: string) => {
  const files = () => snapshot(root, (name) => !name.startsWith(".git/"));
  const before = await files();
  const response = await commands.compare?.({
    cwd: root,
    json: true,
    paths: [],
    requireAdapters: ["bun-check"],
  });
  expect(await files()).toEqual(before);
  return {
    code: response?.exitCode,
    report: CompareReportSchema.parse(JSON.parse(response?.output ?? "")),
  };
};

const missing = ["git", "tsc", "bun"].filter(
  (command) => Bun.which(command) === null
);
const projectTest = (label: string, body: (root: string) => Promise<void>) => {
  if (missing.length > 0) {
    test.skip(`${label} (requires ${missing.join(", ")})`, () => {});
    return;
  }
  test(
    label,
    async () => {
      await withFixture(async ({ main }) => {
        const { root } = main;
        await Promise.all([
          Bun.write(path.join(root, "ropes.toml"), config),
          Bun.write(
            path.join(root, "tsconfig.json"),
            project(["src/nested/a.ts"])
          ),
          Bun.write(path.join(root, "src/nested/a.ts"), "export const x=1;\n"),
          Bun.write(
            path.join(root, ".gitignore"),
            "src/tsconfig.json\ntsconfig.tests.json\nnode_modules/\n"
          ),
        ]);
        await fixtureGit(root, "add", "--all");
        await body(root);
      });
    },
    30_000
  );
};

projectTest("a clean repository qualifies without writes", async (root) => {
  const result = await check(root);
  expect(result.code).toBe(0);
  expect(result.report.adoption?.[0]?.status).toBe("covered");
});

projectTest(
  "a nearer config on disk changes file mode even when ignored by Git",
  async (root) => {
    await Bun.write(
      path.join(root, "src/tsconfig.json"),
      '{"compilerOptions":{"strict":true}}'
    );
    const result = await check(root);
    expect(result.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(result.report.compared[0]?.reason).toContain("src/tsconfig.json");
    expect(result.code).toBe(2);
  }
);
projectTest(
  "an ignored sibling test configuration precludes a single-project claim",
  async (root) => {
    await Bun.write(path.join(root, "tsconfig.tests.json"), "{}");
    const result = await check(root);
    expect(result.report.compared[0]?.reason).toContain("tsconfig.tests.json");
    expect(result.code).toBe(2);
  }
);
projectTest(
  "tracked compiler inputs stay visible even under node_modules",
  async (root) => {
    const file = "node_modules/local.ts";
    await Bun.write(path.join(root, file), "export const local=true;\n");
    await Bun.write(
      path.join(root, "tsconfig.json"),
      project(["src/nested/a.ts", file])
    );
    await fixtureGit(root, "add", "--force", "--", file);
    const result = await check(root);
    expect(
      result.report.compared[0]?.toolOnly.map((input) => input.path)
    ).toEqual([file]);
    expect(result.report.adoption?.[0]?.status).toBe("gap");
    expect(result.code).toBe(1);
  }
);

projectTest(
  "an ignored config in a separate excluded project cannot qualify",
  async (root) => {
    await Bun.write(path.join(root, "other/b.ts"), "export const y=2;\n");
    await Bun.write(path.join(root, "other/tsconfig.json"), project(["b.ts"]));
    await Bun.write(path.join(root, "other/.gitignore"), "tsconfig.json\n");
    await Bun.write(
      path.join(root, "ropes.toml"),
      config.replace('"node_modules/**"', '"other/**"')
    );
    await fixtureGit(root, "add", "--", "other/b.ts");
    const result = await check(root);
    expect(result.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(result.report.compared[0]?.reason).toContain("other/tsconfig.json");
    expect(result.code).toBe(2);
  }
);

projectTest(
  "an enabled comparison reports every input omitted by policy",
  async (root) => {
    await Bun.write(
      path.join(root, "ropes.toml"),
      config.replace("node_modules/**", "src/**")
    );
    const result = await check(root);
    expect(result.report.adoption?.[0]?.status).toBe("gap");
    expect(
      result.report.compared[0]?.toolOnly.map((input) => input.path)
    ).toEqual(["src/nested/a.ts"]);
    expect(result.code).toBe(1);
  }
);

projectTest(
  "only the inherited and unmodified compiler preset is setup",
  async (root) => {
    const native = path.join(root, ROOT_PATH);
    const kept = path.join(root, PRESET_PATH);
    const inputs = project(["src/nested/a.ts"]);
    const setup = await tsconfigPreset().fix({
      package: ".",
      paths: [PRESET_PATH, ROOT_PATH],
      root,
    });
    expect(setup.map((file) => file.status)).toEqual(["fixed", "fixed"]);
    await fixtureGit(root, "add", "--force", "--", PRESET_PATH);
    await Bun.write(
      path.join(root, "ropes.toml"),
      config.replace("preset = false", "preset = true")
    );
    const inherited = await Bun.file(native).text();
    const covered = await check(root);
    expect(covered.code).toBe(0);
    expect(covered.report.adoption?.[0]?.status).toBe("covered");
    await Bun.write(native, inputs);
    const unlinked = await check(root);
    expect(unlinked.report.compared[0]?.reason).toContain(PRESET_PATH);
    await Bun.write(native, inherited);
    await Bun.write(kept, '{"compilerOptions":{},"include":["src"]}');
    const changed = await check(root);
    expect(changed.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(changed.code).toBe(2);
  }
);

projectTest(
  "missing generated types take precedence over a policy exclusion",
  async (root) => {
    await Bun.write(
      path.join(root, "ropes.toml"),
      config.replace("node_modules/**", "src/**")
    );
    await Bun.write(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { types: [] },
        include: ["src/**/*.ts", ".next/types/**/*.ts"],
      })
    );
    const result = await check(root);
    expect(result.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(result.report.compared[0]?.reason).toContain(".next/types");
    expect(result.code).toBe(2);
  }
);
