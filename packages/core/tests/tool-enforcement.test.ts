import { expect, test } from "bun:test";

import type { StepOutcome } from "../src/adapters/adapter.ts";
import { BASE, CONFIG, withRepo } from "./repo-bench.ts";

const found = (...rules: string[]): StepOutcome => ({
  findings: rules.map((rule) => ({
    fixable: false,
    message: `${rule} says no`,
    path: "a.md",
    range: { start: { column: 1, line: 1 } },
    rule,
    severity: "error",
    source: "fake",
  })),
  status: "findings",
});

/** `check a.md` under the levels given, with the tool reporting `rules`. */
const check = (levels: string, rules: string[], overrides = "") =>
  withRepo(
    {
      ...BASE,
      "rope.toml": `${CONFIG}[rules.enforcement]\n${levels}\n${overrides}`,
    },
    { check: () => Promise.resolve(found(...rules)) },
    async ({ run }) => {
      const plain = await run("check", ["a.md"]);
      const structured = await run("check", ["a.md"], { json: true });
      return { ...plain, json: structured.output ?? "" };
    }
  );

test("a tool's own rule takes a level by the finding's source and rule", async () => {
  const one = await check('"fake/R1" = "advisory"', ["R1"]);
  expect(one.exitCode).toBe(0);
  expect(one.output).toContain("1 finding, 1 advisory");
  expect(JSON.parse(one.json)).toMatchObject({
    steps: [
      {
        findings: [
          {
            enforcement: {
              level: "advisory",
              source: { key: "rules.enforcement.fake/R1" },
            },
            rule: "R1",
          },
        ],
      },
    ],
  });

  const other = await check('"fake/R1" = "advisory"', ["R1", "R2"]);
  expect(other.exitCode).toBe(1);
  expect(other.output).toContain("2 findings, 1 advisory");
});

test("every rule of a tool takes one level, and a named rule still wins", async () => {
  const all = await check('"fake/*" = "advisory"', ["R1", "R2"]);
  expect(all.exitCode).toBe(0);
  expect(all.output).toContain("2 findings, 2 advisory");

  const held = await check('"fake/*" = "advisory"\n"fake/R2" = "blocking"', [
    "R1",
    "R2",
  ]);
  expect(held.exitCode).toBe(1);
  expect(held.output).toContain("2 findings, 1 advisory");
});

test("an override sets a tool rule's level for its paths", async () => {
  const blocking = await check(
    '"fake/*" = "advisory"',
    ["R1"],
    '[[overrides]]\npaths = ["a.md"]\n[overrides.rules.enforcement]\n"fake/*" = "blocking"\n'
  );
  expect(blocking.exitCode).toBe(1);
});

test("a deadline on a tool rule is advisory before it and blocking after", async () => {
  const before = await check('"fake/*" = "2999-01-01"', ["R1"]);
  expect(before.exitCode).toBe(0);
  expect(before.output).toContain("1 advisory");
  const after = await check('"fake/R1" = "2000-01-01"', ["R1"]);
  expect(after.exitCode).toBe(1);
});

test("a name that is no shipped rule and no tool's rule is a config error", async () => {
  // `rumdl-preset` keeps the Ropes setup and has no rules of its own.
  for (const name of ["nope/R1", "fake", "fake/", "/R1", "rumdl-preset/*"]) {
    // oxlint-disable-next-line no-await-in-loop -- each run has its own repository
    const ran = await check(`"${name}" = "advisory"`, []);
    expect(ran.exitCode).toBe(2);
    expect(ran.error).toContain(`names unknown rule "${name}"`);
  }
});

test("a tool's level never reaches a file it could not parse or a report Ropes makes", async () => {
  const held = ["syntax", "ropes/fix-conflict", "shared-fact/line-width"];
  const ran = await check('"fake/*" = "advisory"', [...held, "R1"]);
  expect(ran.exitCode).toBe(1);
  expect(ran.output).toContain("4 findings, 1 advisory");
  for (const rule of held) {
    // oxlint-disable-next-line no-await-in-loop -- each run has its own repository
    const named = await check(`"fake/${rule}" = "advisory"`, [rule]);
    expect(named.exitCode).toBe(2);
    expect(named.error).toContain(`names unknown rule "fake/${rule}"`);
  }
});
