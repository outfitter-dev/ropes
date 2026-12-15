import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { localBin } from "../../../tests/local-bin.ts";
import {
  oldFindings,
  parseRun,
} from "../src/adapters/rumdl/migrate/markdownlint/findings.ts";

const HEAD =
  "markdownlint-cli2 v0.24.2 (markdownlint v0.42.2)\nLinting: 2 files\n";

test("a run is read with or without a column and a severity", () => {
  const text = `${HEAD}Summary: 3 issues in 2 files
a.md:3 error MD025/single-title/single-h1 Multiple top-level headings [Context: "x"]
a.md:7:1 MD004/ul-style Unordered list style [Expected: asterisk; Actual: dash]
d [x]/b:c.md:1:1 error MD018/no-missing-space-atx No space after hash
`;
  expect(parseRun(text, ["a.md", "d [x]/b:c.md"])).toEqual({
    findings: [
      { line: 3, path: "a.md", rule: "MD025" },
      { line: 7, path: "a.md", rule: "MD004" },
      { line: 1, path: "d [x]/b:c.md", rule: "MD018" },
    ],
    ok: true,
  });
});

test("a clean run is read as no findings", () => {
  expect(parseRun(`${HEAD}Summary: 0 issues in 0 files\n`, ["a.md"])).toEqual({
    findings: [],
    ok: true,
  });
});

test("a run whose count is not the findings read is not usable", () => {
  const text = `${HEAD}Summary: 2 issues in 1 file\na.md:3 error MD025/single-title Multiple\nsomething else entirely\n`;
  expect(parseRun(text, ["a.md"])).toEqual({
    ok: false,
    reason: "markdownlint-cli2 counted 2 findings, and 1 could be read",
  });
  expect(parseRun("no summary at all\n", ["a.md"])).toMatchObject({
    ok: false,
  });
});

test("a finding on a file that was not given leaves the run unread", () => {
  const text = `${HEAD}Summary: 1 issue in 1 file\nother.md:1 error MD041/first-line-heading First line\n`;
  expect(parseRun(text, ["a.md"])).toMatchObject({ ok: false });
});

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ropes-old-md-"));
  await Bun.write(path.join(root, "a.md"), "# One\n\n# Two\n");
  await Bun.write(path.join(root, "docs/b.md"), "#Bad\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const write = (name: string, text: string) =>
  Bun.write(path.join(root, name), text);

test("a repository with no config for the old linter has nothing to run", async () => {
  expect(await oldFindings(root, ["a.md"])).toBeNull();
});

test("a config that is a script is not run", async () => {
  await write(".markdownlint-cli2.cjs", "throw new Error('ran');\n");
  expect(await oldFindings(root, ["a.md"])).toEqual({
    ok: false,
    reason:
      ".markdownlint-cli2.cjs is a script, and a comparison does not run it. Pass --allow-code=config to `rope compare` to let it run",
    tool: "markdownlint",
  });
});

test("a setup that would write, or change the output, is not run", async () => {
  await write(".markdownlint-cli2.jsonc", '{ "fix": true }\n');
  expect(await oldFindings(root, ["a.md"])).toEqual({
    ok: false,
    reason:
      "`fix` in .markdownlint-cli2.jsonc makes markdownlint-cli2 write, and a comparison writes nothing",
    tool: "markdownlint",
  });
  for (const value of ["1", '"true"']) {
    await write(".markdownlint-cli2.jsonc", `{ "fix": ${value} }\n`);
    expect(await oldFindings(root, ["a.md"])).toMatchObject({ ok: false });
  }
  expect(await oldFindings(root, [path.join(root, "a.md")])).toMatchObject({
    ok: false,
  });
  await write(".markdownlint-cli2.jsonc", '{ "outputFormatters": [] }\n');
  expect(await oldFindings(root, ["a.md"])).toMatchObject({
    ok: false,
    reason:
      "`outputFormatters` in .markdownlint-cli2.jsonc changes what markdownlint-cli2 prints",
  });
});

test("a runner config in a folder of the run is not passed over", async () => {
  await write(".markdownlint.json", "{}\n");
  await write("docs/.markdownlint-cli2.yaml", "fix: true\n");
  expect(await oldFindings(root, ["a.md", "docs/b.md"])).toMatchObject({
    ok: false,
    reason:
      "docs/.markdownlint-cli2.yaml sets markdownlint-cli2 up for one folder, and Ropes did not read what it would do",
  });
});

test("a runner config in any folder above a file is not passed over", async () => {
  await write(".markdownlint.json", "{}\n");
  await write("docs/.markdownlint-cli2.yaml", "fix: true\n");
  await write("docs/guides/c.md", "# C\n\n\n\ntext\n");
  expect(await oldFindings(root, ["docs/guides/c.md"])).toMatchObject({
    ok: false,
    reason:
      "docs/.markdownlint-cli2.yaml sets markdownlint-cli2 up for one folder, and Ropes did not read what it would do",
  });
});

test("a config below the root counts when the root has none", async () => {
  await write("docs/.markdownlint-cli2.jsonc", "{}\n");
  expect(await oldFindings(root, ["a.md"])).toBeNull();
  expect(await oldFindings(root, ["a.md", "docs/b.md"])).toMatchObject({
    ok: false,
    tool: "markdownlint",
  });
});

test("a script below the root is not run", async () => {
  await write(".markdownlint.json", "{}\n");
  await write("docs/.markdownlint.cjs", "throw new Error('ran');\n");
  expect(await oldFindings(root, ["docs/b.md"])).toMatchObject({
    ok: false,
    reason:
      "docs/.markdownlint.cjs is a script markdownlint-cli2 would run for one folder, and a comparison does not run it. Pass --allow-code=config to `rope compare` to let it run",
  });
});

test("a setup that drops the count, or loads code, is not run", async () => {
  await write(".markdownlint-cli2.jsonc", '{ "noProgress": true }\n');
  expect(await oldFindings(root, ["a.md"])).toMatchObject({
    ok: false,
    reason:
      "`noProgress` in .markdownlint-cli2.jsonc keeps markdownlint-cli2 from printing the count Ropes checks its reading against",
  });
  for (const key of ["customRules", "markdownItPlugins", "modulePaths"]) {
    await write(".markdownlint-cli2.jsonc", `{ "${key}": ["./x.cjs"] }\n`);
    expect(await oldFindings(root, ["a.md"])).toEqual({
      ok: false,
      reason: `\`${key}\` in .markdownlint-cli2.jsonc has markdownlint-cli2 load code from the repository, and a comparison does not run it. Pass --allow-code=extensions to \`rope compare\` to let it run`,
      tool: "markdownlint",
    });
  }
});

const WORKSPACE_ROOT = path.resolve(import.meta.dir, "../../..");
const MARKDOWNLINT_BIN = localBin(WORKSPACE_ROOT, "markdownlint-cli2");
const hasNode = Bun.which("node") !== null;
const engineReason = hasNode
  ? MARKDOWNLINT_BIN.reason
  : "skipped: node is not on PATH";
const real = (name: string, body: () => Promise<void>): void => {
  if (hasNode && MARKDOWNLINT_BIN.available) {
    test(name, body);
  } else {
    test.skip(`${name} (${engineReason})`, body);
  }
};

/** Links the checkout's install into the fixture. */
const engine = async (): Promise<void> => {
  await symlink(
    path.join(WORKSPACE_ROOT, "node_modules"),
    path.join(root, "node_modules"),
    "dir"
  );
};

real(
  "the old linter's own findings are read from a real run, and nothing is written",
  async () => {
    await engine();
    await write(
      ".markdownlint-cli2.jsonc",
      '{ "config": { "MD041": false }, "globs": ["**/*.md"] }\n'
    );
    const before = await Bun.file(path.join(root, "docs/b.md")).text();
    expect(await oldFindings(root, ["a.md", "docs/b.md"])).toEqual({
      findings: [
        { line: 3, path: "a.md", rule: "MD025" },
        { line: 1, path: "docs/b.md", rule: "MD018" },
      ],
      ok: true,
      tool: "markdownlint",
    });
    expect(await Bun.file(path.join(root, "docs/b.md")).text()).toBe(before);
  }
);

real(
  "a real run under a fixing config above the file leaves the file alone",
  async () => {
    await engine();
    await write(".markdownlint.json", "{}\n");
    await write("docs/.markdownlint-cli2.yaml", "fix: true\n");
    const fixable = "# C\n\n\n\ntext   \n";
    await write("docs/guides/c.md", fixable);
    expect(await oldFindings(root, ["docs/guides/c.md"])).toMatchObject({
      ok: false,
    });
    expect(await Bun.file(path.join(root, "docs/guides/c.md")).text()).toBe(
      fixable
    );
  }
);

real(
  "rules kept in the package manifest are the ones a real run uses",
  async () => {
    await engine();
    await write(
      "package.json",
      '{ "markdownlint-cli2": { "config": { "MD013": { "line_length": 30 } } } }\n'
    );
    await write(
      "long.md",
      "# T\n\nThis is a prose line that is fifty characters long ok.\n"
    );
    expect(await oldFindings(root, ["long.md"])).toEqual({
      findings: [{ line: 3, path: "long.md", rule: "MD013" }],
      ok: true,
      tool: "markdownlint",
    });
  }
);

real(
  "a rules file below the root, with none at the root, gets a real run",
  async () => {
    await engine();
    await write("docs/.markdownlint.json", '{ "MD041": false }\n');
    expect(await oldFindings(root, ["docs/b.md"])).toEqual({
      findings: [{ line: 1, path: "docs/b.md", rule: "MD018" }],
      ok: true,
      tool: "markdownlint",
    });
  }
);
