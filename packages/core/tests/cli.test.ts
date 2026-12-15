import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import manifest from "../package.json" with { type: "json" };
import { FailureSchema } from "../src/contracts/failure.ts";
import { FixReportSchema } from "../src/contracts/fix.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import { fixtureGit, runEntry } from "./acceptance-repo.ts";

const CLI = fileURLToPath(new URL("../../cli/src/cli.ts", import.meta.url));
/** The repository root, so a relative path means the same from any start. */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

const run = async (...args: string[]) => {
  const child = Bun.spawn(["bun", CLI, ...args], {
    cwd: REPO,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stderr, stdout };
};

test("--version prints the package version", async () => {
  const result = await run("--version");
  expect(result.stdout.trim()).toContain(`rope ${manifest.version}`);
  expect(result.exitCode).toBe(0);
});

test("--help lists the three verbs", async () => {
  const result = await run("--help");
  for (const verb of ["explain", "check", "fix"]) {
    expect(result.stdout).toContain(verb);
  }
});

test("fix --dry-run reports a dry run and leaves the file alone", async () => {
  const before = await Bun.file(
    new URL("../../../README.md", import.meta.url)
  ).text();
  const result = await run("fix", "README.md", "--dry-run", "--json");
  expect(JSON.parse(result.stdout)).toMatchObject({
    dryRun: true,
    schemaVersion: SCHEMA_VERSION,
  });
  expect(
    await Bun.file(new URL("../../../README.md", import.meta.url)).text()
  ).toBe(before);
});

test("explain prints a versioned plan as JSON on stdout", async () => {
  const result = await run("explain", "README.md", "--json");
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    paths: [{ path: "README.md" }],
    schemaVersion: SCHEMA_VERSION,
    selection: { kind: "paths", paths: ["README.md"] },
  });
});

test("an unknown command exits 2", async () => {
  const result = await run("nope");
  expect(result.exitCode).toBe(2);
});

test("an unknown command exits 2, including names Object.prototype has", async () => {
  const results = await Promise.all(
    ["nope", "constructor", "__proto__", "toString"].map((name) => run(name))
  );
  for (const result of results) {
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("unknown command");
  }
});

test("init shows the change and writes nothing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rope-cli-init-"));
  try {
    await fixtureGit(root, "init", "--quiet");
    await Bun.write(path.join(root, "README.md"), "# Fixture\n");
    await fixtureGit(root, "add", "README.md");
    await fixtureGit(root, "commit", "--quiet", "--message", "fixture");
    const cli = new URL("../../cli/src/cli.ts", import.meta.url);
    const preview = await runEntry(cli, ["init"], root);
    expect(preview.exitCode).toBe(0);
    expect(preview.stdout).toContain("rope init --yes");
    const report = await runEntry(cli, ["init", "--json"], root);
    expect(report.exitCode).toBe(0);
    expect(FixReportSchema.parse(JSON.parse(report.stdout)).dryRun).toBe(true);
    expect(await Bun.file(path.join(root, "ropes.toml")).exists()).toBe(false);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("schema prints the JSON Schema of a command's --json output", async () => {
  const result = await run("schema", "preset", "add");
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    properties: { changed: { type: "array" }, dryRun: { type: "boolean" } },
    type: "object",
  });
  const names = await run("schema", "--json");
  expect(JSON.parse(names.stdout)).toEqual({
    commands: [
      "check",
      "check migration",
      "check summary",
      "compare",
      "doctor",
      "explain",
      "explain migration",
      "failure",
      "fix",
      "init",
      "inventory",
      "policy impact",
      "preset",
      "preset add",
      "preset adopt",
      "preset eject",
      "preset list",
      "preset update",
      "rules",
      "rules adopt",
      "rules baseline",
      "rules list",
    ],
    files: ["config"],
    schemaVersion: SCHEMA_VERSION,
  });
  const text = await run("schema");
  expect(text.stdout).toContain("  preset update\n");
  expect(text.stdout).toContain("`rope schema config`");
});

test("with --json a failure is one JSON document on stderr", async () => {
  const results = await Promise.all([
    run("nope", "--json"),
    run("schema", "nope", "--json"),
    run("check", "no-such-file.md", "--json"),
  ]);
  for (const result of results) {
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    const failure = FailureSchema.parse(JSON.parse(result.stderr));
    expect(failure.error.message).not.toStartWith("cinch: ");
  }
  const plain = await run("schema", "nope");
  expect(plain.stderr).toContain("No schema for");
});

test("--allow-code is only for compare, and names nothing when it stands alone", async () => {
  const elsewhere = await run("check", "--allow-code=config", "README.md");
  expect(elsewhere.exitCode).toBe(2);
  expect(elsewhere.stderr).toContain("--allow-code is only for compare.");
  const bare = await run("compare", "--allow-code");
  expect(bare.exitCode).toBe(2);
  expect(bare.stderr).toContain("--allow-code was given no name.");
  const ended = await run("compare", "--allow-code", "--", "config");
  expect(ended.exitCode).toBe(2);
  expect(ended.stderr).toContain("--allow-code was given no name.");
  const twice = await run(
    "compare",
    "--allow-code=config",
    "--allow-code=nope",
    "README.md"
  );
  expect(twice.exitCode).toBe(2);
  expect(twice.stderr).toContain("`nope` is not one of them.");
});

test("--allow-code reads the words after it as names, up to the next option", async () => {
  // A path after the names is read as a name, and the error says where paths go.
  const stray = await run("compare", "--allow-code", "config", "README.md");
  expect(stray.exitCode).toBe(2);
  expect(stray.stderr).toContain("`README.md` is not one of them.");
  expect(stray.stderr).toContain("put paths before it, or after `--`");
  const spaced = await run(
    "compare",
    "--json",
    "--allow-code",
    "config",
    "extensions",
    "--",
    "README.md"
  );
  const equals = await run(
    "compare",
    "--json",
    "--allow-code=config,extensions",
    "README.md"
  );
  expect(spaced.stdout).toContain(
    '"allowedCode": [\n    "config",\n    "extensions"\n  ]'
  );
  expect(spaced.stdout).toBe(equals.stdout);
  expect(spaced.exitCode).toBe(equals.exitCode);
  const before = await run(
    "compare",
    "--json",
    "README.md",
    "--allow-code",
    "config",
    "extensions"
  );
  expect(before.stdout).toBe(equals.stdout);
});

test("--allow-code after a space never turns a path into names, or takes the command", async () => {
  // Every part is a known name, but one word is one name.
  const joined = await run("compare", "--allow-code", "config,extensions");
  expect(joined.exitCode).toBe(2);
  expect(joined.stderr).toContain("`config,extensions` is not a name.");
  const leading = await run("--allow-code", "check", "README.md");
  expect(leading.exitCode).toBe(2);
  expect(leading.stderr).toContain("--allow-code needs the command before it.");
  const named = await run("--allow-code", "compare", "--strict", "docs");
  expect(named.exitCode).toBe(2);
  expect(named.stderr).toContain("--allow-code needs the command before it.");
  const help = await run("--allow-code", "compare", "--help");
  expect(help.exitCode).toBe(0);
  const empty = await run(
    "compare",
    "--allow-code",
    "--allow-code",
    "config",
    "README.md"
  );
  expect(empty.exitCode).toBe(2);
  expect(empty.stderr).toContain("--allow-code was given no name.");
});
