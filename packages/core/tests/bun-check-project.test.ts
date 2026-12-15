import { expect, test } from "bun:test";
import path from "node:path";

import { bunCheckAdapter } from "../src/adapters/bun-check/adapter.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";
import { snapshot } from "./repo-bench.ts";

const adapter = bunCheckAdapter({ configFile: "tsconfig.json" });
const commands = createCommands({ adapters: () => [adapter] });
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
