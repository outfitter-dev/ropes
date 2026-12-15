import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { BUILT_ON_RULE } from "../src/adapters/built-on.ts";
import { engineProblem, fileNames } from "../src/adapters/engine.ts";
import { TYPE_AWARE } from "../src/adapters/oxlint/preset.ts";
import { PRESET_BASE } from "../src/adapters/preset-base.ts";
import { adaptersFor } from "../src/adapters/registry.ts";
import type { CommandRequest } from "../src/commands/command.ts";
import { createCommands } from "../src/commands/registry.ts";
import { DoctorReportSchema } from "../src/contracts/doctor.ts";
import { decodeResult, WireResultSchema } from "../src/contracts/wire.ts";
import { fakeCommand } from "./fake-command.ts";
import { installTools } from "./tool-packages.ts";

const commands = createCommands({ adapters: adaptersFor });
const KEPT = ".ropes/generated/presets/oxlint.ts";

let root = "";
const searched = Bun.env.PATH;

/** Puts a command where a package manager, or a person, would. */
const link = (
  name: string,
  folder: string = path.join(root, "node_modules", ".bin")
): Promise<string> => fakeCommand(path.join(folder, name), "");

/** What the lint preset says about its engine, with nothing else on `PATH`. */
const MISSING =
  "This preset turns on type-aware lint rules, which need `tsrs-lint` or `tsgolint` to run, and neither is installed here or on `PATH`. Add tsrs 7.1.0-beta.tsrs3 as a dev dependency.";

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-engine-")));
  await mkdir(path.join(root, ".git"));
  await installTools(root);
  await Bun.write(
    path.join(root, "ropes.toml"),
    "pilot = 0\n[lint]\npreset = true\n[markdown]\npreset = false\n"
  );
  // A run through the package manager has this repository's own commands
  // on `PATH`, and the fixture must not find its engine there.
  Bun.env.PATH = path.join(root, "bin");
  await link("tsrs-lint");
});
afterEach(async () => {
  Bun.env.PATH = searched;
  await rm(root, { force: true, recursive: true });
});

const run = (verb: string, request: Partial<CommandRequest> = {}) => {
  const command = commands[verb];
  if (!command) {
    throw new Error(`no command ${verb}`);
  }
  return command({ cwd: root, json: true, paths: [], ...request });
};

const install = (version: string): Promise<number> =>
  Bun.write(
    path.join(root, "node_modules", PRESET_BASE.name, "package.json"),
    JSON.stringify({ name: PRESET_BASE.name, version })
  );

/** The findings `check` reports on the kept lint preset. */
const found = async (): Promise<{ rule: string; fixable: boolean }[]> => {
  const checked = await run("check");
  return decodeResult(
    WireResultSchema.parse(JSON.parse(checked.output ?? "null"))
  ).steps.flatMap((step) =>
    step.path === KEPT
      ? step.findings.map(({ fixable, rule }) => ({ fixable, rule }))
      : []
  );
};

test("the engine the lint preset names is the one this repository installs", async () => {
  const manifest: unknown = await Bun.file(
    path.join(import.meta.dir, "..", "..", "..", "package.json")
  ).json();
  const [name = "", version] = TYPE_AWARE.install.split(" ");
  expect(manifest).toMatchObject({
    devDependencies: { [name]: version },
  });
  // The package links the command Oxlint looks for first.
  const [first = ""] = TYPE_AWARE.commands;
  const bin = path.join(import.meta.dir, "../../../node_modules/.bin");
  const linked = await Promise.all(
    fileNames(first).map((file) => Bun.file(path.join(bin, file)).exists())
  );
  expect(linked.some(Boolean)).toBe(true);
});

test("the engine is looked for where Oxlint looks, and a package folder alone does not serve", async () => {
  const none = {};
  expect(await engineProblem(TYPE_AWARE, root, none)).toBeNull();
  await rm(path.join(root, "node_modules", ".bin"), { recursive: true });
  await Bun.write(
    path.join(root, "node_modules", "tsrs", "package.json"),
    JSON.stringify({ name: "tsrs", version: "7.1.0" })
  );
  expect(await engineProblem(TYPE_AWARE, root, none)).toBe(MISSING);

  const nested = path.join(root, "packages", "app");
  await link("tsgolint");
  expect(await engineProblem(TYPE_AWARE, nested, none)).toBeNull();
});

test("the variable that names the engine is the only place looked when it is set", async () => {
  const elsewhere = path.join(root, "tools");
  const executable = await link("tsgolint", elsewhere);
  const at = (value: string) =>
    engineProblem(TYPE_AWARE, root, { OXLINT_TSGOLINT_PATH: value });
  await rm(path.join(root, "node_modules", ".bin"), { recursive: true });
  expect(await at(elsewhere)).toBeNull();
  expect(await at(executable)).toBeNull();

  await link("tsrs-lint");
  expect(await at("")).not.toBeNull();
  expect(fileNames("tsgolint", "win32")).toEqual([
    "tsgolint.CMD",
    "tsgolint.exe",
  ]);
  expect(fileNames("tsgolint", "linux")).toEqual(["tsgolint"]);
  // Oxlint runs at the root, so a relative path starts there.
  expect(await at(path.relative(root, executable))).toBeNull();
  const gone = path.join(root, "gone");
  expect(await at(gone)).toBe(
    `This preset turns on type-aware lint rules, and \`OXLINT_TSGOLINT_PATH\` names \`${gone}\`, where there is no \`tsrs-lint\` or \`tsgolint\` to run them. Point it at one, or unset it.`
  );
});

test.each(["tsrs-lint", "tsgolint"])(
  "doctor reports the lint preset without a type-aware engine, and passes with %s",
  async (name) => {
    await install(PRESET_BASE.version);
    await rm(path.join(root, "node_modules", ".bin"), { recursive: true });
    const missing = await run("doctor", { fix: true });
    const { result } = DoctorReportSchema.parse(
      JSON.parse(missing.output ?? "null")
    );
    expect(missing.exitCode).toBe(1);
    expect(
      result.steps
        .flatMap((step) => step.findings)
        .filter((finding) => finding.rule === BUILT_ON_RULE)
        .map(({ message, path: file }) => ({ file, message }))
    ).toEqual([{ file: KEPT, message: MISSING }]);

    await link(name);
    expect(await found()).toEqual([]);
  }
);

test("an engine on PATH that no package installed serves", async () => {
  await install(PRESET_BASE.version);
  await rm(path.join(root, "node_modules", ".bin"), { recursive: true });
  await link("tsrs-lint", path.join(root, "bin"));
  await run("doctor", { fix: true });
  expect(await found()).toEqual([]);
});

test("a root config that turns type-aware rules off needs no engine", async () => {
  await install(PRESET_BASE.version);
  await rm(path.join(root, "node_modules", ".bin"), { recursive: true });
  await run("doctor", { fix: true });
  expect(await found()).toEqual([{ fixable: false, rule: BUILT_ON_RULE }]);

  const config = path.join(root, "oxlint.config.ts");
  const text = await Bun.file(config).text();
  const off = (options: string): string =>
    text.replace("...preset", `...preset, ${options}`);
  await Bun.write(config, off("// options: { typeAware: false }\n"));
  expect(await found()).toEqual([{ fixable: false, rule: BUILT_ON_RULE }]);
  // A glob inside a string is not a comment, so what sits between two is read.
  await Bun.write(
    config,
    off(
      'ignorePatterns: ["dist/**"], options: { typeAware: false }, overrides: [{ files: ["**/*.test.ts"], rules: {} }]'
    )
  );
  expect(await found()).toEqual([]);
  // Something spread in, or a second mention, could turn it back on.
  await Bun.write(config, off("options: { typeAware: false, ...shared }"));
  expect(await found()).toEqual([{ fixable: false, rule: BUILT_ON_RULE }]);
  await Bun.write(
    config,
    off("options: { typeAware: false }, other: { typeAware: true }")
  );
  expect(await found()).toEqual([{ fixable: false, rule: BUILT_ON_RULE }]);
  await Bun.write(config, off("options: { typeAware: false }"));
  expect(await found()).toEqual([]);
});

test("a missing package and a missing engine are both reported", async () => {
  await rm(path.join(root, "node_modules", ".bin"), { recursive: true });
  await run("doctor", { fix: true });
  expect(await found()).toEqual([
    { fixable: false, rule: BUILT_ON_RULE },
    { fixable: false, rule: BUILT_ON_RULE },
  ]);
});
