import { expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { oldRules } from "../src/adapters/rumdl/migrate/markdownlint/compared-rules.ts";

const ready = Bun.which("rumdl") !== null;
const inRoot = async (
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-rd-")));
  try {
    await mkdir(path.join(root, ".git"));
    await Promise.all(
      Object.entries(files).map(([name, text]) =>
        Bun.write(path.join(root, name), text)
      )
    );
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};
/** A real-engine test. It says so when the engine is not there to run it. */
const withEngine = (
  name: string,
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
) => {
  test(name, async () => {
    if (!ready) {
      console.warn(`skipped: rumdl is not on PATH, so "${name}" did not run`);
      return;
    }
    await inRoot(files, body);
  });
};

withEngine(
  "the engine's own settings are set beside the old config",
  {
    ".markdownlint.json": JSON.stringify({
      MD007: { indent: 4 },
      MD009: { br_spaces: 2 },
      MD013: { line_length: 120 },
      "no-inline-html": false,
    }),
    ".rumdl.toml":
      '[global]\ndisable = ["MD013", "MD041"]\n\n[MD007]\nindent = 2\n',
  },
  async (root) => {
    expect(await oldRules(root)).toEqual({
      differences: [
        {
          kind: "option",
          option: "indent",
          replaced: 4,
          ropes: 2,
          rule: "MD007",
        },
        { kind: "state", replaced: "on", ropes: "off", rule: "MD013" },
        { kind: "state", replaced: "off", ropes: "on", rule: "MD033" },
        { kind: "state", replaced: "unstated", ropes: "off", rule: "MD041" },
      ],
      file: ".markdownlint.json",
      notes: [],
      ok: true,
      tool: "markdownlint",
    });
    expect(
      await Array.fromAsync(new Bun.Glob("**").scan({ cwd: root, dot: true }))
    ).toHaveLength(2);
  }
);

withEngine(
  "a config that is a script is not read",
  { ".markdownlint.cjs": "module.exports = { MD013: false };\n" },
  async (root) => {
    const answer = await oldRules(root);
    expect(answer).toMatchObject({ ok: false, tool: "markdownlint" });
  }
);

withEngine(
  "an option the engine renames is set beside its new name",
  {
    ".markdownlint.json": JSON.stringify({ MD013: { stern: true } }),
    ".rumdl.toml": "[MD013]\nstrict = false\n",
  },
  async (root) => {
    expect(await oldRules(root)).toMatchObject({
      differences: [
        { kind: "option", option: "strict", replaced: true, ropes: false },
      ],
      notes: [],
    });
  }
);

withEngine(
  "a config the engine cannot read is named in the reason",
  { ".markdownlint.json": "{}", ".rumdl.toml": "[global\n" },
  async (root) => {
    const answer = await oldRules(root);
    expect(answer).toMatchObject({ ok: false });
    expect(answer !== null && !answer.ok ? answer.reason : "").toContain(
      "could not read its settings"
    );
  }
);

test("no old config is nothing to compare", async () => {
  await inRoot({ "a.md": "# A\n" }, async (root) => {
    expect(await oldRules(root)).toBeNull();
  });
});

test("an engine that does not answer leaves the rules uncompared", async () => {
  await inRoot({ ".markdownlint.json": "{}" }, async (root) => {
    const answer = await oldRules(root, "ropes-test-no-such-rumdl");
    expect(answer).toMatchObject({ ok: false });
  });
});
