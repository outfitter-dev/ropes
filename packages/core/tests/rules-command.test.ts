import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { CommandRequest } from "../src/commands/command.ts";
import { commands } from "../src/commands/registry.ts";
import { RulesReportSchema } from "../src/contracts/rules-report.ts";

let root = "";
const put = (name: string, text: string): Promise<number> =>
  Bun.write(path.join(root, name), text);
const config = (
  rules: string,
  packs = 'packs = ["config"]\n'
): Promise<number> =>
  put("ropes.toml", `pilot = 0\n\n[rules]\n${packs}${rules}`);

const run = async (request: Partial<CommandRequest> = {}) => {
  const response = await commands.rules?.({
    cwd: root,
    json: true,
    paths: [],
    ...request,
  });
  if (response === undefined) {
    throw new Error("the rules command is not registered");
  }
  return response;
};
const report = async (request: Partial<CommandRequest> = {}) => {
  const response = await run(request);
  return RulesReportSchema.parse(JSON.parse(response.output ?? "null"));
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-rules-")));
  await mkdir(path.join(root, ".git"));
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

const only = async (request: Partial<CommandRequest> = {}) => {
  const { packs } = await report(request);
  const pack = packs.find(({ name }) => name === "config");
  if (pack === undefined) {
    throw new Error("the config pack is not listed");
  }
  return pack;
};

const state = async (request: Partial<CommandRequest> = {}) => {
  const pack = await only(request);
  return pack.state;
};

test("a pack with a file here is on, and without one is not relevant", async () => {
  await config("enabled = true\n");
  expect(await state()).toBe("not-relevant");
  await put("tsconfig.json", "{}\n");
  const pack = await only();
  expect(pack).toMatchObject({ found: "tsconfig.json", state: "on" });
  expect(pack.rules.map((rule) => rule.state)).toEqual(["on"]);
});

test("a name the config turns off is off, pack or rule", async () => {
  await put("tsconfig.json", "{}\n");
  await config('enabled = true\noff = ["config"]\n');
  expect(await only()).toMatchObject({
    rules: [{ state: "off" }],
    state: "off",
  });
  await config('enabled = true\noff = ["config/tsconfig-extends"]\n');
  expect(await only()).toMatchObject({
    rules: [{ id: "config/tsconfig-extends", state: "off" }],
    state: "on",
  });
});

test("with rules not switched on, the packs are still listed", async () => {
  await put("ropes.toml", 'pilot = 0\n\n[rules]\npacks = ["config"]\n');
  await put("tsconfig.json", "{}\n");
  const listed = await report();
  expect(listed.enabled).toBe(false);
  expect(await state()).toBe("not-enabled");
  const shown = await run({ json: false });
  expect(shown.output).toStartWith(
    "Rules are not switched on here, so none of these run. Set `enabled = true` under `[rules]` in ropes.toml to run them."
  );
  expect(shown.output).toContain(
    "config  would run, since tsconfig.json is here (ropes.toml: rules.packs)"
  );
});

test("a relevant pack the config does not name is not adopted", async () => {
  await config("enabled = true\n", "");
  await put("tsconfig.json", "{}\n");
  expect(await state()).toBe("not-adopted");
  const shown = await run({ json: false });
  expect(shown.output).toContain(
    "config  not adopted, and tsconfig.json is here. Run `rope rules adopt config` to run it"
  );
});

test("a pack name nothing has is refused", async () => {
  await config("enabled = true\n", 'packs = ["nope"]\n');
  const refused = await run();
  expect(refused.exitCode).toBe(2);
  expect(refused.error).toBe(
    'rope: ropes.toml: rules.packs: Ropes ships no rule pack named "nope".'
  );
});

test("it lists the whole repository from a folder inside it", async () => {
  await config("enabled = true\n");
  await put("tsconfig.json", "{}\n");
  await put("docs/guide.md", "# Guide\n");
  expect(await state({ cwd: path.join(root, "docs") })).toBe("on");
});

test("the text names the local rule folders", async () => {
  await config('enabled = true\nlocal = ["rules"]\n');
  await put(
    "rules/no-thing.yml",
    "id: no-thing\nlanguage: TypeScript\nrule:\n  pattern: thing\n"
  );
  const shown = await run({ json: false });
  expect(shown.exitCode).toBe(0);
  expect(shown.output).toContain(
    "Local rules\n  rules  (ropes.toml: rules.local)"
  );
});

test("local folders show before rules are on alongside unrelated shared tables", async () => {
  await put("ropes.toml", 'pilot = 0\n[rules]\nlocal = ["rules"]\n');
  await put("outfitter.toml", '[other]\nname = "sample"\n');
  await put("tsconfig.json", "{}\n");
  const shown = await run({ json: false });
  expect(shown.output).toStartWith(
    "Rules are not switched on here, so none of these run. Set `enabled = true` under `[rules]` in ropes.toml to run them."
  );
  expect(shown.output).toContain(
    "Local rules\n  rules  (ropes.toml: rules.local)"
  );
});

test("an action it does not have is refused", async () => {
  await config("enabled = true\n");
  const refused = await run({ action: "nope" });
  expect(refused.exitCode).toBe(2);
  expect(refused.error).toBe(
    'rope: unknown rules action "nope". Use list or adopt.'
  );
});

test("a named pack whose files the config leaves out is noted", async () => {
  await put("tsconfig.json", "{}\n");
  // With no `include`, the files a pack that is on reads are covered.
  await config("enabled = true\n");
  expect(await report().then((one) => one.notes)).toEqual([]);
  await put(
    "ropes.toml",
    'pilot = 0\ninclude = ["**/*.md"]\n\n[rules]\nenabled = true\npacks = ["config"]\n'
  );
  const note =
    'config will not run yet: ropes.toml leaves out the files it reads, such as tsconfig.json. Add "**/tsconfig.json" to `include` to run it.';
  expect(await report().then((one) => one.notes)).toEqual([note]);
  const shown = await run({ json: false });
  expect(shown.output).toEndWith(`\n\n${note}`);
  await put(
    "ropes.toml",
    'pilot = 0\ninclude = ["**/*.json"]\n\n[rules]\nenabled = true\npacks = ["config"]\n'
  );
  expect(await report().then((one) => one.notes)).toEqual([]);
  await put("ropes.toml", "pilot = 0\n\n[rules]\nenabled = true\n");
  expect(await report().then((one) => one.notes)).toEqual([]);
});
