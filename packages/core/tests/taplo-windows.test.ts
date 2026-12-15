import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { windowsSchemaArgs } from "../src/adapters/taplo/windows-schema.ts";

const bound =
  '[[rule]]\ninclude = ["app.toml"]\n[rule.schema]\npath = "my schema.json"\n';

const inRepo = async (
  config: string,
  body: (root: string) => Promise<void>
) => {
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "taplo-drive-"))
  );
  const previous = Bun.env.TAPLO_CONFIG;
  delete Bun.env.TAPLO_CONFIG;
  try {
    await Bun.write(path.join(root, ".taplo.toml"), config);
    await Bun.write(path.join(root, "app.toml"), "valid = true\n");
    await body(root);
  } finally {
    if (previous === undefined) {
      delete Bun.env.TAPLO_CONFIG;
    } else {
      Bun.env.TAPLO_CONFIG = previous;
    }
    await rm(root, { force: true, recursive: true });
  }
};

test("the Windows schema argument binds only the selected literal file", async () => {
  await inRepo(bound, async (root) => {
    expect(await windowsSchemaArgs(root, "app.toml")).toEqual([
      "--schema",
      pathToFileURL(path.join(root, "my schema.json")).href,
    ]);
    expect(await windowsSchemaArgs(root, "nested/app.toml")).toEqual([]);
  });
});

test("the Windows binding follows explicit config and resolves from the root", async () => {
  await inRepo(bound, async (root) => {
    Bun.env.TAPLO_CONFIG = "config/alternate.toml";
    await Bun.write(
      path.join(root, Bun.env.TAPLO_CONFIG),
      '[schema]\npath = "other.json"\n'
    );
    expect(await windowsSchemaArgs(root, "app.toml")).toEqual([
      "--schema",
      pathToFileURL(path.join(root, "other.json")).href,
    ]);
  });
});

const expectUncertain = async (root: string) => {
  const outcome: unknown = await windowsSchemaArgs(root, "app.toml").catch(
    (error: unknown) => error
  );
  expect(outcome).toBeInstanceOf(Error);
  expect(String(outcome)).toContain("schema");
};

test("Windows leaves ordinary config alone and refuses uncertain schema precedence", async () => {
  await inRepo('exclude = ["other.toml"]\n', async (root) => {
    expect(await windowsSchemaArgs(root, "app.toml")).toEqual([]);
    for (const config of [
      bound.replace("app.toml", "*.toml"),
      bound.replace("app.toml", "./app.toml"),
      bound.replace("app.toml", "foo/../app.toml"),
      bound.replace("include =", 'keys = ["app"]\ninclude ='),
      bound.replace("my schema.json", "C:relative.json"),
      bound.replace("my schema.json", "https://example.invalid/schema"),
      bound + bound,
    ]) {
      await Bun.write(path.join(root, ".taplo.toml"), config);
      await expectUncertain(root);
    }
    await Bun.write(path.join(root, ".taplo.toml"), bound);
    await Bun.write(path.join(root, "app.toml"), 'example = "$schema"');
    expect(await windowsSchemaArgs(root, "app.toml")).toHaveLength(2);
    for (const source of [
      '"$schema" = "./other.json"',
      '"\\u0024schema" = "./other.json"',
      "#:schema ./other.json",
    ]) {
      await Bun.write(path.join(root, "app.toml"), source);
      await expectUncertain(root);
    }
  });
});
