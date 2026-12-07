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

const lines = (toml: string, old: Record<string, unknown>) => ({
  ".markdownlint.json": JSON.stringify(old),
  ".rumdl.toml": toml,
});
const rows = async (root: string) => {
  const answer = await oldRules(root);
  return answer !== null && answer.ok ? answer : undefined;
};

withEngine(
  "the engine says which rules run, whatever its lists say",
  lines('[global]\ndisable = ["all"]\nenable = ["MD001"]\n', {
    MD001: true,
    MD007: true,
    MD013: { enabled: false },
  }),
  async (root) => {
    const answer = await rows(root);
    expect(answer?.differences).toEqual([
      { kind: "state", replaced: "on", ropes: "off", rule: "MD007" },
    ]);
    expect(answer?.notes).toHaveLength(1);
  }
);

withEngine(
  "an empty `enable` list here runs nothing",
  lines("[global]\nenable = []\n", { MD001: true }),
  async (root) => {
    const answer = await rows(root);
    expect(answer?.differences).toEqual([
      { kind: "state", replaced: "on", ropes: "off", rule: "MD001" },
    ]);
  }
);

withEngine(
  "a rule shipped switched off runs once every rule is asked for",
  lines('[global]\nextend-enable = ["all"]\n', { MD060: true }),
  async (root) => {
    expect(await rows(root)).toMatchObject({ differences: [], notes: [] });
  }
);

withEngine(
  "the shared line limit is the rule's limit",
  lines("[global]\nline-length = 120\n\n[MD013]\nline-length = 80\n", {
    MD013: { line_length: 80 },
  }),
  async (root) => {
    const answer = await rows(root);
    expect(answer?.differences).toEqual([
      {
        kind: "option",
        option: "line-length",
        replaced: 80,
        ropes: 120,
        rule: "MD013",
      },
    ]);
  }
);

withEngine(
  "an option the importer drops or copies is checked with the engine",
  lines("[MD013]\nheading-line-length = 120\n", {
    MD009: { code_blocks: true },
    MD013: { heading_line_length: 100 },
  }),
  async (root) => {
    const answer = await rows(root);
    expect(answer?.differences).toEqual([
      {
        kind: "option",
        option: "heading-line-length",
        replaced: 100,
        ropes: 120,
        rule: "MD013",
      },
    ]);
    expect(answer?.notes).toEqual([
      "`code_blocks` on MD009 has no equivalent here.",
    ]);
  }
);

withEngine(
  "an option the engine has is set beside itself, whatever the importer wrote",
  lines("[MD009]\ncode-blocks = false\n\n[MD013]\nstern = false\n", {
    MD009: { code_blocks: true },
    MD013: { stern: true },
  }),
  async (root) => {
    const answer = await rows(root);
    expect(answer?.differences).toEqual([
      {
        kind: "option",
        option: "stern",
        replaced: true,
        ropes: false,
        rule: "MD013",
      },
    ]);
    expect(answer?.notes).toEqual([
      "`code_blocks` on MD009 has no equivalent here.",
    ]);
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
