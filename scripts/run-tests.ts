#!/usr/bin/env bun

import { availableParallelism } from "node:os";
import path from "node:path";

import { Glob, spawn } from "bun";

/**
 * Heavyweight standalone-binary and npm-release qualification suites.
 * They run in `bun run test:qualification` and CI, keeping inner-loop
 * `bun run test` fast without deleting or weakening coverage.
 */
const QUALIFICATION_TESTS = new Set([
  "packages/cli/tests/binary.test.ts",
  "tests/npm-release.test.ts",
]);

const TEST_ROOTS = ["packages", "scripts", "tests"] as const;

const discoverTests = async (): Promise<string[]> => {
  const found: string[] = [];
  for (const root of TEST_ROOTS) {
    // eslint-disable-next-line no-await-in-loop -- deterministic root order
    for await (const relative of new Glob("**/*.test.ts").scan({ cwd: root })) {
      const file = relative.replaceAll(path.sep, "/");
      if (file.split("/").includes("node_modules")) {
        continue;
      }
      found.push(`${root}/${file}`);
    }
  }
  return found.toSorted();
};

const VALUE_FLAGS = new Set([
  "-t",
  "--test-name-pattern",
  "--timeout",
  "--bail",
  "--rerun-each",
  "--max-concurrency",
  "--parallel",
  "--parallel-delay",
  "--shard",
  "--timings",
  "--reporter",
  "--reporter-outfile",
  "--preload",
  "--seed",
  "--coverage-dir",
  "--coverage-reporter",
  "--config",
]);

const hasPositionalFilter = (argv: readonly string[]): boolean => {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    if (token === "--") {
      return index < argv.length - 1;
    }
    if (token.startsWith("-")) {
      if (!token.includes("=") && VALUE_FLAGS.has(token)) {
        index += 1;
      }
      continue;
    }
    return true;
  }
  return false;
};

const cleanEnv = (): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = {
    ...process.env,
    NO_COLOR: "1",
  };
  delete env.FORCE_COLOR;
  delete env.CLICOLOR_FORCE;
  return env;
};

const args = process.argv.slice(2);
const qualification = args.includes("--qualification");
const forwarded = args.filter((arg) => arg !== "--qualification");

const concurrency = Math.min(8, Math.max(2, availableParallelism()));

let command: string[];
if (qualification) {
  command = [
    process.execPath,
    "test",
    "--parallel=2",
    "--timeout=30000",
    ...QUALIFICATION_TESTS,
    ...forwarded,
  ];
} else if (hasPositionalFilter(forwarded)) {
  command = [process.execPath, "test", ...forwarded];
} else {
  const discovered = await discoverTests();
  const inner = discovered.filter((file) => !QUALIFICATION_TESTS.has(file));
  command = [
    process.execPath,
    "test",
    `--parallel=${concurrency}`,
    // A single CLI scenario can spawn a dozen processes on the Windows runner.
    process.platform === "win32" ? "--timeout=90000" : "--timeout=20000",
    ...forwarded,
    ...inner,
  ];
}

const child = spawn(command, {
  env: cleanEnv(),
  stderr: "inherit",
  stdout: "inherit",
});
process.exit(await child.exited);
