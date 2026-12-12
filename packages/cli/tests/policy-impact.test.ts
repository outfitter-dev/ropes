import { expect, test } from "bun:test";
import path from "node:path";

import { PolicyImpactSchema } from "@ropes/core";

import {
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);
const BEFORE = "2027-01-31T00:00:00Z";
const AFTER = "2027-02-01T00:00:00Z";
const RULE = "ast-grep/config/tsconfig-extends";

const POLICY = `pilot = 0
include = ["**/tsconfig.json"]
[markdown]
enabled = false
preset = false
[toml]
enabled = false
[rules]
enabled = true
packs = ["config"]
[rules.enforcement]
"config/tsconfig-extends" = "2027-02-01"
`;

test("observed deadline impact accounts for held findings without writing", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is absent, so the observed impact proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), POLICY);
    for (const name of ["a", "b", "c"]) {
      await Bun.write(
        path.join(main.root, `packages/${name}/tsconfig.json`),
        "{}\n"
      );
    }
    await Bun.write(
      path.join(main.root, ".ropes/baseline.json"),
      JSON.stringify({
        entries: { "packages/a/tsconfig.json": { [RULE]: 1 } },
        version: 0,
      })
    );
    const before = await main.files();
    const ran = await runEntry(
      ROPE,
      [
        "policy",
        "impact",
        BEFORE,
        AFTER,
        "packages/a",
        "packages/b",
        "packages/c",
        "--json",
      ],
      main.root
    );
    expect(ran.exitCode).toBe(0);
    const report = PolicyImpactSchema.parse(json(ran));
    expect(report.incomplete).toEqual([]);
    expect(report.totals).toEqual({
      after: { advisory: 1, blocking: 2, held: 1 },
      before: { advisory: 3, blocking: 0, held: 0 },
    });
    expect(report.groups).toHaveLength(3);
    expect(report.groups[0]).toMatchObject({
      after: { advisory: 1, blocking: 0, held: 1 },
      before: { advisory: 1, blocking: 0, held: 0 },
    });
    expect(report.groups.slice(1).map((group) => group.after.blocking)).toEqual(
      [1, 1]
    );
    expect(await main.files()).toEqual(before);
    const invalid = await runEntry(
      ROPE,
      ["policy", "impact", AFTER, BEFORE],
      main.root
    );
    expect(invalid.exitCode).toBe(2);
  });
});

test("missing engine leaves observed impact incomplete", async () => {
  await withFixture(async ({ main, emptyPath }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), POLICY);
    await Bun.write(path.join(main.root, "packages/a/tsconfig.json"), "{}\n");
    const ran = await runEntry(
      ROPE,
      ["policy", "impact", BEFORE, AFTER, "packages/a", "--json"],
      main.root,
      emptyPath
    );
    expect(ran.exitCode).toBe(2);
    const report = PolicyImpactSchema.parse(json(ran));
    expect(report.incomplete.length).toBeGreaterThan(0);
    expect(report.groups).toEqual([]);
  });
});
