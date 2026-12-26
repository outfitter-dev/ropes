import { expect, test } from "bun:test";
import path from "node:path";

import { adaptersFor } from "../src/adapters/registry.ts";
import type { CommandRequest } from "../src/commands/command.ts";
import { createCommands } from "../src/commands/registry.ts";
import { fixtureGit, withFixture } from "./acceptance-repo.ts";
import { snapshot } from "./repo-bench.ts";

const commands = createCommands({ adapters: adaptersFor });
const config = `pilot = 0
[typescript]
enabled = true
preset = false
projects = ["tsconfig.json"]
`;
const native = {
  compilerOptions: { noEmit: true, strict: true, types: [] },
  include: ["src/**/*.ts", "gen/**/*.d.ts"],
};

const guardTest = (label: string, body: (root: string) => Promise<void>) => {
  if (Bun.which("bun") === null || Bun.which("git") === null) {
    test.skip(`${label} (requires Bun and Git)`, () => {});
    return;
  }
  test(
    label,
    async () => {
      await withFixture(async ({ main: { root } }) => {
        await Promise.all([
          Bun.write(path.join(root, "ropes.toml"), config),
          Bun.write(path.join(root, "tsconfig.json"), JSON.stringify(native)),
          Bun.write(path.join(root, "src/a.ts"), "export const value = 1;\n"),
          Bun.write(
            path.join(root, "gen/types.d.ts"),
            "export declare const value: number;\n"
          ),
          Bun.write(path.join(root, ".gitignore"), "gen/\nnode_modules/\n"),
          Bun.write(
            path.join(root, "package.json"),
            JSON.stringify({
              scripts: { check: 'bun -e \'Bun.write("script-ran", "yes")\'' },
            })
          ),
        ]);
        await fixtureGit(root, "add", "--all");
        await body(root);
      });
    },
    30_000
  );
};

const refuses = async (
  root: string,
  reason: RegExp,
  request: Partial<CommandRequest> = {}
) => {
  const before = await snapshot(root, (name) => !name.startsWith(".git/"));
  const index = await Bun.file(path.join(root, ".git/index")).arrayBuffer();
  const result = await commands.check?.({
    cwd: root,
    json: true,
    paths: [],
    ...request,
  });
  expect(await snapshot(root, (name) => !name.startsWith(".git/"))).toEqual(
    before
  );
  expect(await Bun.file(path.join(root, ".git/index")).arrayBuffer()).toEqual(
    index
  );
  expect(await Bun.file(path.join(root, "script-ran")).exists()).toBe(false);
  const text = `${result?.error ?? ""}\n${result?.output ?? ""}`;
  expect(text).not.toMatch(
    /unrecognized key|unknown.*(?:projects|required_inputs)/iu
  );
  expect(result?.exitCode).toBe(2);
  expect(text).toMatch(reason);
};

const policyCases: readonly (readonly [string, string])[] = [
  ["an exclusion removes one project input", 'exclude = ["gen/**"]\n'],
  [
    "an exclusion removes the entire project",
    'exclude = ["src/**", "gen/**"]\n',
  ],
  [
    "an override disables a project member",
    '[[overrides]]\npaths = ["gen/**"]\n[overrides.typescript]\nenabled = false\n',
  ],
];
for (const [label, policy] of policyCases) {
  guardTest(label, async (root) => {
    await Bun.write(
      path.join(root, "ropes.toml"),
      config.replace("pilot = 0\n", `pilot = 0\n${policy}`)
    );
    await refuses(
      root,
      /(?:excluded|disabled|coverage|omit|missing|selected).*(?:project|input)|(?:project|input).*(?:excluded|disabled|coverage|omit|missing|selected)/isu
    );
  });
}

guardTest(
  "a required generated input cannot disappear behind an optional glob",
  async (root) => {
    await Bun.write(
      path.join(root, "ropes.toml"),
      `${config}required_inputs = ["gen/needed.d.ts"]\n`
    );
    await refuses(root, /gen\/needed\.d\.ts/u);
  }
);

const partial: readonly (readonly [string, Partial<CommandRequest>])[] = [
  ["a named file selection", { paths: ["src/a.ts"] }],
  ["an explicitly changed selection", { changes: "staged" }],
];
for (const [label, request] of partial) {
  guardTest(`${label} never reads as a passed project`, async (root) => {
    await Bun.write(
      path.join(root, "src/a.ts"),
      'export const value: number = "text";\n'
    );
    await fixtureGit(root, "add", "--all");
    const result = await commands.check?.({
      cwd: root,
      json: false,
      paths: [],
      ...request,
    });
    expect(result?.output).toContain("Types were not checked.");
    expect(result?.output).toContain("(tsconfig.json)");
    expect(result?.output).not.toContain("bun-check");
  });
}

guardTest(
  "an empty compiler program cannot establish project coverage",
  async (root) => {
    await Bun.write(
      path.join(root, "tsconfig.json"),
      JSON.stringify({ ...native, include: ["absent/**/*.ts"] })
    );
    await refuses(root, /(?:no|empty|zero).*(?:input|file|project)|TS18003/isu);
  }
);

guardTest(
  "an additional compiler config leaves the single project ambiguous",
  async (root) => {
    await Bun.write(path.join(root, "tsconfig.tests.json"), "{}");
    await refuses(root, /tsconfig\.tests\.json/u);
  }
);

guardTest("project references require explicit handling", async (root) => {
  await Bun.write(
    path.join(root, "tsconfig.json"),
    JSON.stringify({ ...native, references: [{ path: "./other" }] })
  );
  await Bun.write(
    path.join(root, "other/tsconfig.json"),
    JSON.stringify({ files: [] })
  );
  await refuses(root, /referenc/iu);
});
