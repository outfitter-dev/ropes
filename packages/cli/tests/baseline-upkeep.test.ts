import { expect, test } from "bun:test";
import { mkdir, rm, symlink } from "node:fs/promises";
import path from "node:path";

import { parseResult } from "@ropes/core";

import { BASELINE_FILE } from "../../core/src/contracts/baseline.ts";
import { DoctorReportSchema } from "../../core/src/contracts/doctor.ts";
import { json, withFixture } from "../../core/tests/acceptance-repo.ts";
import { BASE, BLOCKING, RULE } from "./enforcement-fixture.ts";

const record = (entries: Record<string, Record<string, number>>) =>
  `${JSON.stringify({ entries, version: 0 }, null, 2)}\n`;

test("check warns about a directory or dangling record without holding any findings", async () => {
  await withFixture(async ({ main }) => {
    const target = path.join(main.root, BASELINE_FILE);
    await Bun.write(path.join(main.root, "ropes.toml"), BASE);
    await mkdir(target, { recursive: true });
    for (const problem of ["not a file", "a link that leads to no file"]) {
      const result = await main.rope(["check", "--json"]);
      const parsed = parseResult(json(result));
      if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.error));
      }
      expect(parsed.value.baseline).toBeUndefined();
      expect(parsed.value.notices).toContain(
        `${BASELINE_FILE} is ${problem}, so no record is read.`
      );
      if (problem === "not a file") {
        await rm(target, { recursive: true });
        await symlink("absent.json", target);
      }
    }
  });
});

test("rules baseline refuses a record it cannot write, even as root", async () => {
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), BASE);
    const parent = path.join(main.root, ".ropes");
    await Bun.write(parent, "do not replace\n");
    const ran = await main.rope(["rules", "baseline", "--yes"]);
    expect(ran.exitCode).toBe(2);
    expect(ran.stderr).toContain(
      `${BASELINE_FILE} could not be read or written`
    );
    expect(await Bun.file(parent).text()).toBe("do not replace\n");
  });
});

test("doctor keeps counts when the check cannot run", async () => {
  await withFixture(async ({ main, emptyPath }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), BASE);
    await Bun.write(path.join(main.root, BLOCKING), "{}\n");
    const target = path.join(main.root, BASELINE_FILE);
    const saved = record({ [BLOCKING]: { [`ast-grep/${RULE}`]: 1 } });
    await Bun.write(target, saved);
    const ran = await main.rope(["doctor", "--fix", "--json"], {
      path: emptyPath,
    });
    expect(ran.exitCode).toBe(2);
    expect(DoctorReportSchema.parse(json(ran)).baseline).toMatchObject({
      checked: true,
      incomplete: true,
      lowered: 0,
      written: false,
    });
    expect(await Bun.file(target).text()).toBe(saved);
  });
});

test("doctor leaves a tool's own count for review and preserves CRLF when dropping a file", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn("skipped: doctor needs ast-grep to confirm skipped counts");
    return;
  }
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "ropes.toml"), BASE);
    await Bun.write(path.join(main.root, BLOCKING), "{}\n");
    const target = path.join(main.root, BASELINE_FILE);
    const kept = { [BLOCKING]: { "ast-grep/local-rule": 2 } };
    const saved = record({
      ...kept,
      "gone.json": { "ast-grep/local-rule": 1 },
    }).replaceAll("\n", "\r\n");
    await Bun.write(target, saved);
    const ran = await main.rope(["doctor", "--fix", "--json"]);
    expect(DoctorReportSchema.parse(json(ran)).baseline).toMatchObject({
      dropped: ["gone.json"],
      lowered: 0,
      skipped: 2,
      written: true,
    });
    expect(await Bun.file(target).text()).toBe(
      record(kept).replaceAll("\n", "\r\n")
    );
  });
});
