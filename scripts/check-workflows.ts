#!/usr/bin/env bun

import { spawn } from "bun";

const commands = [
  ["actionlint", "-shellcheck=", "-pyflakes="],
  [
    "zizmor",
    "--offline",
    "--no-progress",
    "--strict-collection",
    ".github/workflows",
  ],
  ["pinact", "run", "--fix=false", "--no-api"],
];

const results = await Promise.all(
  commands.map(async (command) => {
    const child = spawn(command, {
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).bytes(),
      new Response(child.stderr).bytes(),
      child.exited,
    ]);
    return { exitCode, stderr, stdout };
  })
);

for (const result of results) {
  if (result.stdout.length > 0) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr.length > 0) {
    process.stderr.write(result.stderr);
  }
}

const failed = results.find((result) => result.exitCode !== 0);
if (failed !== undefined) {
  process.exit(failed.exitCode);
}
