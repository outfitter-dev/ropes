import assert from "node:assert/strict";
import { mkdir, readdir, realpath } from "node:fs/promises";
import path from "node:path";

import workspace from "../../../package.json" with { type: "json" };
import { run } from "../../cli/scripts/packed-run.ts";
import manifest from "../package.json" with { type: "json" };

const object = (input: string) => {
  const value: unknown = JSON.parse(input);
  assert.ok(
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
  return value;
};

export const smoke = async (scratch: string, archive: string) => {
  const consumer = path.join(scratch, "consumer");
  const target = path.join(scratch, "target");
  await mkdir(consumer);
  await mkdir(target);
  await Bun.write(
    path.join(consumer, "package.json"),
    JSON.stringify({
      dependencies: { [manifest.name]: archive },
      devDependencies: {
        "@types/bun": workspace.devDependencies["@types/bun"],
      },
      private: true,
      type: "module",
    })
  );
  await run([process.execPath, "install", "--ignore-scripts"], consumer);
  const installed = await realpath(
    path.join(consumer, "node_modules", manifest.name)
  );
  assert.ok(installed.startsWith(`${consumer}${path.sep}`));
  const executable = path.join(consumer, "node_modules/.bin/rigging");
  assert.equal(await realpath(executable), path.join(installed, "src/cli.ts"));
  const packageText = await Bun.file(
    path.join(installed, "package.json")
  ).text();
  const installedPackage = object(packageText);
  assert.ok("version" in installedPackage);
  assert.equal(installedPackage.version, manifest.version);
  const help = await run([executable, "--help"], consumer);
  assert.ok(help.startsWith("Usage: rigging"));
  await run([executable, "--unknown"], consumer, { exitCode: 2 });
  await run([executable, path.join(scratch, "absent"), "--json"], consumer, {
    exitCode: 2,
  });
  const source = path.join(target, "index.ts");
  await Bun.write(source, "export const value = 1;\n");
  const clean = await run([executable, target, "--json"], consumer);
  const cleanReport = object(clean);
  assert.ok("outcome" in cleanReport);
  assert.equal(cleanReport.outcome, "clean");
  assert.equal(await Bun.file(source).text(), "export const value = 1;\n");
  const failing = "// @ts-ignore\nexport const value = 1;\n";
  await Bun.write(source, failing);
  const findings = await run([executable, target, "--json"], consumer, {
    exitCode: 1,
  });
  assert.ok(findings.includes("rigging/suppression-reason"));
  assert.equal(await Bun.file(source).text(), failing);
  await Bun.write(
    path.join(consumer, "check.ts"),
    `
import { inspect, type Report } from "@ropes/rigging";
const report: Report = await inspect(process.argv[2] ?? ".");
console.log(JSON.stringify(report));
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
        strict: true,
        target: "ESNext",
        types: ["bun"],
      },
      include: ["check.ts"],
    })
  );
  await run([process.execPath, "check", "--no-script"], consumer);
  const api = await run([process.execPath, "check.ts", target], consumer);
  assert.deepEqual(JSON.parse(api), JSON.parse(findings));
  assert.deepEqual(await readdir(target), ["index.ts"]);
  console.log("Clean external Rigging CLI/API consumer passed.");
};
