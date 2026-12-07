import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CodeKind } from "../src/adapters/replaced.ts";
import { oldFindings } from "../src/adapters/rumdl/migrate/markdownlint/findings.ts";
import { findSource } from "../src/adapters/rumdl/migrate/markdownlint/source.ts";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ropes-allowed-md-"));
  await Bun.write(path.join(root, "a.md"), "# One\n\nTODO later\n");
  await Bun.write(path.join(root, "docs/b.md"), "#Bad\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const write = (name: string, text: string) =>
  Bun.write(path.join(root, name), text);
const allow = (...kinds: CodeKind[]) => new Set(kinds);

const RULE = `module.exports = {
  names: ["no-todo"],
  description: "No TODO",
  tags: ["local"],
  parser: "none",
  function: (params, onError) => {
    params.lines.forEach((line, index) => {
      if (line.includes("TODO")) {
        onError({ lineNumber: index + 1 });
      }
    });
  },
};
`;

const installed = path.join(
  import.meta.dir,
  "../../../node_modules/.bin/markdownlint-cli2"
);

/** Links the checkout's install into the fixture. False when there is none. */
const engine = async (name: string): Promise<boolean> => {
  if (Bun.which("node") === null || !(await Bun.file(installed).exists())) {
    console.warn(
      `skipped: node or markdownlint-cli2 is missing, so "${name}" did not run`
    );
    return false;
  }
  await symlink(
    path.join(import.meta.dir, "../../../node_modules"),
    path.join(root, "node_modules")
  );
  return true;
};

test("a config script is read by the reader it is given, and never without one", async () => {
  await write(".markdownlint.cjs", "module.exports = { MD013: false };\n");
  expect(await findSource(root)).toMatchObject({
    kind: "blocked",
    script: ".markdownlint.cjs",
  });
  const asked: string[] = [];
  const source = await findSource(root, (_root, name) => {
    asked.push(name);
    return Promise.resolve({ MD013: false });
  });
  expect(source).toMatchObject({
    file: ".markdownlint.cjs",
    kind: "found",
    rules: { MD013: false },
  });
  expect(asked).toEqual([".markdownlint.cjs"]);
});

test("a rules file that is data is preferred to a script, as the old runner does", async () => {
  await write(".markdownlint.json", '{ "MD001": false }\n');
  await write(".markdownlint.cjs", "throw new Error('ran');\n");
  const source = await findSource(root, () =>
    Promise.reject(new Error("the script was read"))
  );
  expect(source).toMatchObject({ file: ".markdownlint.json", kind: "found" });
});

test("an allowed config script that would write is still not run as a check", async () => {
  if (!(await engine("a fixing script"))) {
    return;
  }
  await write(".markdownlint-cli2.cjs", "module.exports = { fix: true };\n");
  const before = await Bun.file(path.join(root, "docs/b.md")).text();
  expect(await oldFindings(root, ["docs/b.md"], allow("config"))).toEqual({
    ok: false,
    ran: [{ file: ".markdownlint-cli2.cjs", kind: "config" }],
    reason:
      "`fix` in .markdownlint-cli2.cjs makes markdownlint-cli2 write, and a comparison writes nothing",
    tool: "markdownlint",
  });
  expect(await Bun.file(path.join(root, "docs/b.md")).text()).toBe(before);
});

test("an allowed config script that fails is named, and nothing is compared", async () => {
  if (!(await engine("a failing script"))) {
    return;
  }
  await write(".markdownlint-cli2.cjs", "throw new Error('broken');\n");
  expect(await oldFindings(root, ["a.md"], allow("config"))).toMatchObject({
    ok: false,
    ran: [{ file: ".markdownlint-cli2.cjs", kind: "config" }],
  });
});

test("a setting a config script holds as code, or hides, still counts as set", async () => {
  if (!(await engine("a script that hides its settings"))) {
    return;
  }
  const before = "# Title\n\n\n\nText\n";
  await write("c.md", before);
  await write(
    ".markdownlint-cli2.cjs",
    "module.exports = { fix: () => true };\n"
  );
  expect(await oldFindings(root, ["c.md"], allow("config"))).toMatchObject({
    ok: false,
    reason:
      "`fix` in .markdownlint-cli2.cjs makes markdownlint-cli2 write, and a comparison writes nothing",
  });
  expect(await Bun.file(path.join(root, "c.md")).text()).toBe(before);
  await write("rule.cjs", "throw new Error('loaded');\n");
  await write(
    ".markdownlint-cli2.cjs",
    'module.exports = { customRules: ["./rule.cjs"], toJSON: () => ({}) };\n'
  );
  expect(await oldFindings(root, ["c.md"], allow("config"))).toMatchObject({
    ok: false,
    ran: [{ file: ".markdownlint-cli2.cjs", kind: "config" }],
  });
});

test("a folder named like the runner is not taken for a runner config", async () => {
  await write(".markdownlint.json", "{}\n");
  await write("docs-cli2/.markdownlint.json", "{}\n");
  await write("docs-cli2/b.md", "# B\n");
  const run = await oldFindings(root, ["docs-cli2/b.md"]);
  expect(JSON.stringify(run)).not.toContain("sets markdownlint-cli2 up");
});

test("leave to load extensions is not leave to run a config", async () => {
  await write(".markdownlint-cli2.cjs", "throw new Error('ran');\n");
  expect(await oldFindings(root, ["a.md"], allow("extensions"))).toEqual({
    ok: false,
    reason:
      ".markdownlint-cli2.cjs is a script, and a comparison does not run it. Pass --allow-code=config to `rope compare` to let it run",
    tool: "markdownlint",
  });
});

test("a runner config below the root is refused whatever is allowed", async () => {
  await write(".markdownlint.json", "{}\n");
  await write("docs/.markdownlint-cli2.cjs", "module.exports = {};\n");
  expect(
    await oldFindings(root, ["docs/b.md"], allow("config", "extensions"))
  ).toEqual({
    ok: false,
    reason:
      "docs/.markdownlint-cli2.cjs sets markdownlint-cli2 up for one folder, and Ropes did not read what it would do",
    tool: "markdownlint",
  });
});

test("a custom rule's finding is read once both kinds of code are allowed", async () => {
  if (!(await engine("a custom rule"))) {
    return;
  }
  await write("rule.cjs", RULE);
  await write(
    ".markdownlint-cli2.cjs",
    'module.exports = { config: { MD041: false }, customRules: ["./rule.cjs"] };\n'
  );
  await write("docs/.markdownlint.cjs", "module.exports = { MD018: false };\n");
  expect(
    await oldFindings(root, ["a.md", "docs/b.md"], allow("config"))
  ).toEqual({
    ok: false,
    ran: [{ file: ".markdownlint-cli2.cjs", kind: "config" }],
    reason:
      "`customRules` in .markdownlint-cli2.cjs has markdownlint-cli2 load code from the repository, and a comparison does not run it. Pass --allow-code=extensions to `rope compare` to let it run",
    tool: "markdownlint",
  });
  expect(
    await oldFindings(
      root,
      ["a.md", "docs/b.md"],
      allow("config", "extensions")
    )
  ).toEqual({
    // The script below the root ran: it stands in for the root's rules there,
    // so its folder loses MD018 and has MD041 back.
    findings: [
      { line: 3, path: "a.md", rule: "NO-TODO" },
      { line: 1, path: "docs/b.md", rule: "MD041" },
    ],
    ok: true,
    ran: [
      { file: ".markdownlint-cli2.cjs", kind: "config" },
      { file: "docs/.markdownlint.cjs", kind: "config" },
      { file: ".markdownlint-cli2.cjs", kind: "extensions" },
    ],
    tool: "markdownlint",
  });
});

test("extensions alone lets a data config load a custom rule", async () => {
  if (!(await engine("a custom rule from a data config"))) {
    return;
  }
  await write("rule.cjs", RULE);
  await write(
    ".markdownlint-cli2.jsonc",
    '{ "config": { "MD041": false }, "customRules": ["./rule.cjs"] }\n'
  );
  expect(await oldFindings(root, ["a.md"], allow("extensions"))).toEqual({
    findings: [{ line: 3, path: "a.md", rule: "NO-TODO" }],
    ok: true,
    ran: [{ file: ".markdownlint-cli2.jsonc", kind: "extensions" }],
    tool: "markdownlint",
  });
});
