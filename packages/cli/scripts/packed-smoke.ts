import assert from "node:assert/strict";
import { mkdir, realpath, rm } from "node:fs/promises";
import path from "node:path";

import workspace from "../../../package.json" with { type: "json" };
import core from "../../core/package.json" with { type: "json" };
import { RulesAdoptReportSchema } from "../../core/src/contracts/rules-report.ts";
import cli from "../package.json" with { type: "json" };
import fixture from "../tests/fixtures/outfitter/package.json" with { type: "json" };
import { packConsumer, proveConsumer } from "./packed-consumer.ts";
import { proveDelegation } from "./packed-delegation.ts";
import { run } from "./packed-run.ts";

const decode = (text: string): unknown => JSON.parse(text);

export const smoke = async (
  folder: string,
  coreArchive: string,
  cliArchive: string
) => {
  const consumer = path.join(folder, "consumer");
  const devDependencies = {
    "@types/bun": workspace.devDependencies["@types/bun"],
  };
  const [fixtureArchive] = await Promise.all([
    packConsumer(folder),
    mkdir(consumer).then(() =>
      run(["git", "init", "--quiet", "--template="], consumer)
    ),
  ]);
  await Bun.write(
    path.join(consumer, "package.json"),
    JSON.stringify({
      dependencies: {
        [core.name]: coreArchive,
        [cli.name]: cliArchive,
        [fixture.name]: fixtureArchive,
      },
      devDependencies,
      // The consumer and CLI can both reference an unpublished core version.
      overrides: { [core.name]: coreArchive },
      private: true,
      type: "module",
    })
  );
  await run([process.execPath, "install", "--ignore-scripts"], consumer);
  await Promise.all(
    [core.name, cli.name].map(async (name) => {
      const installed = await realpath(
        path.join(consumer, "node_modules", name)
      );
      if (!installed.startsWith(`${consumer}${path.sep}`)) {
        throw new Error(
          `The external consumer linked ${name} outside its install`
        );
      }
    })
  );
  const installedCore: unknown = await Bun.file(
    path.join(consumer, "node_modules", core.name, "package.json")
  ).json();
  const installedCli: unknown = await Bun.file(
    path.join(consumer, "node_modules", cli.name, "package.json")
  ).json();
  if (
    typeof installedCore !== "object" ||
    installedCore === null ||
    !("version" in installedCore) ||
    installedCore.version !== core.version ||
    typeof installedCli !== "object" ||
    installedCli === null ||
    !("dependencies" in installedCli) ||
    typeof installedCli.dependencies !== "object" ||
    installedCli.dependencies === null ||
    Object.entries(installedCli.dependencies).find(
      ([name]) => name === core.name
    )?.[1] !== core.version
  ) {
    throw new Error(
      "The packed CLI must depend on the exact packed core version"
    );
  }
  const executable = path.join(consumer, "node_modules/.bin/rope");
  await Bun.write(
    path.join(consumer, "package.json"),
    JSON.stringify({
      dependencies: {
        [core.name]: core.version,
        [cli.name]: cli.version,
        [fixture.name]: fixture.version,
      },
      devDependencies,
      private: true,
      type: "module",
    })
  );
  await run(["git", "add", "package.json"], consumer);
  await run(
    [
      "git",
      "-c",
      "user.name=Ropes",
      "-c",
      "user.email=ropes@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--message",
      "packed consumer",
    ],
    consumer
  );
  const version = await run([executable, "--version"], consumer);
  if (version.trim() !== `rope ${cli.version}\n${await realpath(executable)}`) {
    throw new Error(`Unexpected rope version ${version}`);
  }
  await Bun.write(
    path.join(consumer, "README.md"),
    "# Packed consumer\n\nText.\n"
  );
  const config = path.join(consumer, "ropes.toml");
  const managed = path.join(consumer, ".ropes");
  const preview = await run([executable, "init", "--json"], consumer);
  assert.ok(preview.includes(".ropes/generated/"));
  assert.equal(await Bun.file(config).exists(), false);
  const index = Bun.file(path.join(consumer, ".git/index"));
  const before = await index.bytes();
  await run([executable, "init", "--yes"], consumer);
  assert.equal(await Bun.file(config).exists(), true);
  await run([executable, "check", "README.md", "--json"], consumer);
  assert.deepEqual(await index.bytes(), before);
  await rm(config);
  await rm(managed, { recursive: true });
  await rm(path.join(consumer, ".rumdl.toml"));
  const legacyConfig = path.join(consumer, "cinch.toml");
  await Bun.write(legacyConfig, "pilot = 0\n");
  await run([executable, "preset", "--json"], consumer, { exitCode: 2 });
  assert.equal(await Bun.file(legacyConfig).text(), "pilot = 0\n");
  assert.deepEqual(await index.bytes(), before);
  await rm(legacyConfig);
  await Bun.write(config, "pilot = 0\n");
  const presets = await run([executable, "preset", "--json"], consumer, {
    exitCode: 1,
  });
  assert.ok(presets.includes(".ropes/generated/presets/rumdl.toml"));
  await Bun.write(
    path.join(consumer, "explain.ts"),
    `
import { explain, parsePlan } from "@ropes/core";
import { renderPlanJson } from "@ropes/core/render";
const result = await explain({ cwd: process.cwd(), paths: ["README.md"] });
if (!result.ok) throw new Error(result.error);
const wire = renderPlanJson(result.value.plan);
const fromWire = parsePlan(JSON.parse(wire));
if (!fromWire.ok) throw new Error(JSON.stringify(fromWire.error));
const fromDomain = parsePlan(result.value.plan);
if (!fromDomain.ok) throw new Error(JSON.stringify(fromDomain.error));
console.log(wire);
`
  );
  await Bun.write(
    path.join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        allowImportingTsExtensions: true,
        module: "Preserve",
        moduleResolution: "Bundler",
        noEmit: true,
        skipLibCheck: true,
        strict: true,
        target: "ESNext",
        types: ["bun"],
      },
      include: ["explain.ts"],
    })
  );
  const [, apiText, commandText, configSchema, rule, packs, rulesPreview] =
    await Promise.all([
      run([process.execPath, "check", "--no-script"], consumer),
      run([process.execPath, "explain.ts"], consumer),
      run([executable, "explain", "README.md", "--json"], consumer),
      run([executable, "schema", "config"], consumer),
      run(
        [executable, "explain", "--rule", "config/tsconfig-extends", "--json"],
        consumer
      ),
      run([executable, "rules", "--json"], consumer),
      run([executable, "rules", "adopt", "config", "--json"], consumer),
    ]);
  console.log("The external consumer type-checked against packed core.");
  const api = decode(apiText);
  const command = decode(commandText);
  if (JSON.stringify(api) !== JSON.stringify(command)) {
    throw new Error(
      "The packed CLI and public core API produced different plans"
    );
  }
  if (!configSchema.includes('"title": "ropes.toml"')) {
    throw new Error("Packed rope did not emit the Ropes config schema");
  }
  if (!rule.includes('"id": "config/tsconfig-extends"')) {
    throw new Error(
      "The packed rule lookup did not find its bundled definition"
    );
  }
  if (!packs.includes('"packs"')) {
    throw new Error("The packed CLI did not expose rule-pack inspection");
  }
  const adoption = RulesAdoptReportSchema.parse(JSON.parse(rulesPreview));
  assert.deepEqual(adoption.adopted, ["config"]);
  assert.deepEqual(adoption.changed, ["ropes.toml"]);
  assert.ok(adoption.diff.includes('+packs = ["config"]'));
  assert.equal(adoption.written, false);
  assert.equal(
    await Bun.file(path.join(consumer, "ropes.toml")).text(),
    "pilot = 0\n"
  );
  await proveConsumer(consumer);
  await proveDelegation(folder, consumer);
};
