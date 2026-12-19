import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CodeKind } from "../src/adapters/replaced.ts";
import { oldRules } from "../src/adapters/rumdl/migrate/markdownlint/compared-rules.ts";
import { oldFindings } from "../src/adapters/rumdl/migrate/markdownlint/findings.ts";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "ropes-scoped-md-"));
  await Bun.write(path.join(root, "a.md"), "# One\n\nTODO later\n");
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const write = (name: string, text: string) =>
  Bun.write(path.join(root, name), text);
const scoped = (files: {
  readonly config?: readonly string[];
  readonly extensions?: readonly string[];
}) => Object.assign(new Set<CodeKind>(), { files });

const nonRegularAlias = async (name: string, target: string) => {
  if (process.platform === "win32") {
    await mkdir(path.join(root, name));
    return;
  }
  await symlink(target, path.join(root, name));
};

const modules = path.join(import.meta.dir, "../../../node_modules");
const binaries = path.join(modules, ".bin");

const engine = async (name: string): Promise<boolean> => {
  if (
    Bun.which("node") === null ||
    Bun.which("markdownlint-cli2", { PATH: binaries }) === null
  ) {
    console.warn(
      `skipped: node or markdownlint-cli2 is missing, so "${name}" did not run`
    );
    return false;
  }
  await symlink(
    modules,
    path.join(root, "node_modules"),
    process.platform === "win32" ? "junction" : "dir"
  );
  return true;
};

const rule = (name: string, marker: string) => `
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(marker)}, "loaded");
module.exports = {
  names: [${JSON.stringify(name)}],
  description: "No TODO",
  tags: ["local"],
  parser: "none",
  function: (params, onError) => {
    params.lines.forEach((line, index) => {
      if (line.includes("TODO")) onError({ lineNumber: index + 1 });
    });
  },
};
`;

test("a scoped config is refused before an unlisted script is read", async () => {
  const marker = path.join(root, "config-ran");
  await write(
    ".markdownlint-cli2.cjs",
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); module.exports = {};\n`
  );

  const ran = await oldFindings(
    root,
    ["a.md"],
    scoped({ config: ["reviewed.cjs"] })
  );

  expect(ran).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(ran)).toContain(".markdownlint-cli2.cjs");
  expect(JSON.stringify(ran)).toContain("not allowed");
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("a scoped config must be a canonical regular nonsymlink file", async () => {
  const marker = path.join(root, "config-ran");
  await write(
    "actual.cjs",
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); module.exports = {};\n`
  );
  await nonRegularAlias(".markdownlint-cli2.cjs", "actual.cjs");

  const ran = await oldFindings(
    root,
    ["a.md"],
    scoped({ config: [".markdownlint-cli2.cjs"] })
  );

  expect(ran).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(ran)).toContain("regular nonsymlink file");
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("a directory at a script entry cannot make a comparison disappear", async () => {
  const runner = ".markdownlint-cli2.cjs";
  await mkdir(path.join(root, runner));
  const leave = scoped({ config: [runner] });
  for (const result of await Promise.all([
    oldFindings(root, ["a.md"], leave),
    oldRules(root, "rumdl", leave),
  ])) {
    expect(result).toMatchObject({ ok: false, tool: "markdownlint" });
    expect(JSON.stringify(result)).toContain("regular nonsymlink file");
  }
});

test("a scoped nested config is refused before markdownlint starts", async () => {
  const marker = path.join(root, "nested-ran");
  await write(".markdownlint.json", "{}\n");
  await write("docs/a.md", "# One\n");
  await write(
    "docs/.markdownlint.cjs",
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); module.exports = {};\n`
  );

  const ran = await oldFindings(
    root,
    ["docs/a.md"],
    scoped({ config: ["different.cjs"] })
  );

  expect(ran).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(ran)).toContain("docs/.markdownlint.cjs");
  expect(JSON.stringify(ran)).toContain("not allowed");
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("scoped config names the exact root and nested scripts chosen by markdownlint", async () => {
  if (!(await engine("scoped config scripts"))) {
    return;
  }
  const marker = path.join(root, "selected");
  await write(".markdownlint-cli2.cjs", "module.exports = {};\n");
  await write("docs/a.md", "# One\n");
  await write(
    "docs/.markdownlint.cjs",
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); module.exports = {};\n`
  );
  await write(
    "docs/.markdownlint.mjs",
    'throw new Error("shadowed script");\n'
  );
  const config = [".markdownlint-cli2.cjs", "docs/.markdownlint.cjs"];
  const result = await oldFindings(root, ["docs/a.md"], scoped({ config }));
  expect(result).toMatchObject({
    ok: true,
    ran: config.map((file) => ({ file, kind: "config" })),
  });
  expect(await Bun.file(marker).exists()).toBe(true);
});

test("the rules comparison refuses an unlisted config before reading it", async () => {
  const marker = path.join(root, "rules-config-ran");
  await write(
    ".markdownlint.cjs",
    `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); module.exports = {};\n`
  );

  const compared = await oldRules(
    root,
    "rumdl",
    scoped({ config: ["reviewed.cjs"] })
  );
  expect(compared).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(compared)).toContain("not allowed");
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("a scoped custom rule runs, but one unlisted rule refuses the whole start", async () => {
  if (!(await engine("scoped custom rules"))) {
    return;
  }

  const allowedMarker = path.join(root, "allowed-ran");
  const refusedMarker = path.join(root, "refused-ran");
  await write("rules/allowed.cjs", rule("allowed-todo", allowedMarker));
  await write("rules/refused.cjs", rule("refused-todo", refusedMarker));
  await write(
    ".markdownlint-cli2.jsonc",
    '{ "config": { "MD041": false }, "customRules": ["./rules/allowed.cjs"] }\n'
  );
  const leave = scoped({ extensions: ["rules/allowed.cjs"] });

  expect(await oldFindings(root, ["a.md"], leave)).toEqual({
    findings: [{ line: 3, path: "a.md", rule: "ALLOWED-TODO" }],
    ok: true,
    ran: [{ file: "rules/allowed.cjs", kind: "extensions" }],
    tool: "markdownlint",
  });
  expect(await Bun.file(allowedMarker).exists()).toBe(true);

  await rm(allowedMarker);
  await write(
    ".markdownlint-cli2.jsonc",
    '{ "config": { "MD041": false }, "customRules": ["./rules/allowed.cjs", "./rules/refused.cjs"] }\n'
  );
  const refused = await oldFindings(root, ["a.md"], leave);
  expect(refused).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(refused)).toContain("rules/refused.cjs");
  expect(JSON.stringify(refused)).toContain("not allowed");
  expect(await Bun.file(allowedMarker).exists()).toBe(false);
  expect(await Bun.file(refusedMarker).exists()).toBe(false);
});

test("scoped extensions refuse dynamic and non-file loading forms", async () => {
  const leave = scoped({ extensions: ["plugin.cjs"] });
  for (const table of [
    '{ "markdownItPlugins": ["./plugin.cjs"] }\n',
    '{ "modulePaths": ["./plugins"] }\n',
    '{ "customRules": ["some-package"] }\n',
    '{ "customRules": "./plugin.cjs" }\n',
  ]) {
    await write(".markdownlint-cli2.jsonc", table);
    const ran = await oldFindings(root, ["a.md"], leave);
    expect(ran).toMatchObject({ ok: false, tool: "markdownlint" });
    expect(JSON.stringify(ran)).toContain("scoped");
  }
});

test("a scoped custom rule must be a canonical regular nonsymlink file", async () => {
  const marker = path.join(root, "linked-rule-ran");
  await write("rules/actual.cjs", rule("linked-todo", marker));
  await nonRegularAlias("rules/link.cjs", "actual.cjs");
  await write(
    ".markdownlint-cli2.jsonc",
    '{ "customRules": ["./rules/link.cjs"] }\n'
  );

  const ran = await oldFindings(
    root,
    ["a.md"],
    scoped({ extensions: ["rules/link.cjs"] })
  );
  expect(ran).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(ran)).toContain("regular nonsymlink file");
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("an unused extension grant leaves a config-only comparison intact", async () => {
  if (!(await engine("unused extension grant"))) {
    return;
  }
  const marker = path.join(root, "unused-rule-ran");
  await write("rule.cjs", rule("unused-rule", marker));
  await write(
    ".markdownlint-cli2.cjs",
    "module.exports = { config: { MD041: false } };\n"
  );
  const config = [".markdownlint-cli2.cjs"];
  const alone = await oldFindings(root, ["a.md"], scoped({ config }));
  const together = await oldFindings(
    root,
    ["a.md"],
    scoped({ config, extensions: ["rule.cjs"] })
  );
  expect(alone).toMatchObject({
    ok: true,
    ran: [{ file: ".markdownlint-cli2.cjs", kind: "config" }],
  });
  expect(together).toEqual(alone);
  expect(await Bun.file(marker).exists()).toBe(false);
});

test("a script-derived extension list cannot use scoped leave", async () => {
  const configMarker = path.join(root, "config-ran");
  const ruleMarker = path.join(root, "rule-ran");
  await write("rule.cjs", rule("script-todo", ruleMarker));
  await write(
    ".markdownlint-cli2.cjs",
    `require("node:fs").writeFileSync(${JSON.stringify(configMarker)}, "ran"); module.exports = { customRules: ["./rule.cjs"] };\n`
  );
  const ran = await oldFindings(
    root,
    ["a.md"],
    scoped({
      config: [".markdownlint-cli2.cjs"],
      extensions: ["rule.cjs"],
    })
  );

  expect(ran).toMatchObject({ ok: false, tool: "markdownlint" });
  expect(JSON.stringify(ran)).toContain("script-derived");
  expect(await Bun.file(configMarker).exists()).toBe(true);
  expect(await Bun.file(ruleMarker).exists()).toBe(false);
});
