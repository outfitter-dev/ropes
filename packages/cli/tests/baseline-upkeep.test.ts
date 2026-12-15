import { expect, test } from "bun:test";
import { mkdir, rm, symlink } from "node:fs/promises";
import path from "node:path";

import { parseResult } from "@ropes/core";

import { BASELINE_FILE } from "../../core/src/contracts/baseline.ts";
import { DoctorReportSchema } from "../../core/src/contracts/doctor.ts";
import { json, withFixture } from "../../core/tests/acceptance-repo.ts";
import { BASE, BLOCKING, RULE } from "./enforcement-fixture.ts";
import { RULE as LOCAL } from "./trace-fixture.ts";

const record = (entries: Record<string, Record<string, number>>) =>
  `${JSON.stringify({ entries, version: 0 }, null, 2)}\n`;

test.each(["local", "project"])(
  "a setup preview checks the same ignored %s rules as the real repair",
  async (mode) => {
    if (Bun.which("ast-grep") === null || Bun.which("rumdl") === null) {
      console.warn(
        "skipped: preview of local rules requires ast-grep and rumdl"
      );
      return;
    }
    await withFixture(async ({ main }) => {
      const write = (file: string, text: string) =>
        Bun.write(path.join(main.root, file), text);
      await write(
        "ropes.toml",
        `pilot = 0\n[toml]\nenabled = false\n[rules]\nenabled = true\n${mode === "local" ? 'local = ["rules"]\n' : ""}`
      );
      await write(".gitignore", "rules/\nutils/\nsgconfig.yml\n");
      if (mode === "project") {
        await write("sgconfig.yml", "ruleDirs: [rules]\nutilDirs: [utils]\n");
        await write(
          "utils/private.yml",
          'id: is-private\nlanguage: typescript\nrule:\n  pattern: import { $NAME } from "./private/types"\n'
        );
        await write(
          "rules/guard.yml",
          "id: private-import\nlanguage: typescript\nseverity: error\nmessage: Use the public import.\nrule:\n  matches: is-private\n"
        );
      } else {
        await write("rules/guard.yml", LOCAL);
      }
      await write(
        "src/foo.ts",
        'import { PrivateType } from "./private/types";\n'
      );
      await write(
        BASELINE_FILE,
        record({ "src/foo.ts": { "ast-grep/local/private-import": 1 } })
      );
      const before = await main.files();
      const dry = await main.rope(["doctor", "--fix", "--dry-run", "--json"]);
      const preview = DoctorReportSchema.parse(json(dry));
      expect(await main.files()).toEqual(before);
      const fix = await main.rope(["doctor", "--fix", "--json"]);
      const actual = DoctorReportSchema.parse(json(fix));
      expect(actual.changed.length).toBeGreaterThan(0);
      expect(actual.baseline).toMatchObject({
        checked: true,
        incomplete: false,
        skipped: 0,
      });
      expect(preview.baseline).toEqual(actual.baseline);
      expect(dry.exitCode).toBe(fix.exitCode);
    });
  }
);

test("baseline previews keep ignored link targets from workspace checks", async () => {
  if (
    process.platform === "win32" ||
    Bun.which("lychee") === null ||
    Bun.which("rumdl") === null
  ) {
    console.warn(
      "skipped: baseline preview requires supported lychee and rumdl"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    const write = (file: string, text: string) =>
      Bun.write(path.join(main.root, file), text);
    await write(
      "ropes.toml",
      "pilot = 0\n[markdown]\nlinks = true\n[toml]\nenabled = false\n"
    );
    await write(".gitignore", "generated/\n");
    await write("generated/guide.md", "# Guide\n");
    await write("index.md", "# Index\n\n[Guide](generated/guide.md)\n");
    await write(
      BASELINE_FILE,
      record({ "index.md": { "lychee/local-file": 1 } })
    );
    const before = await main.files();
    const dry = await main.rope(["doctor", "--fix", "--dry-run", "--json"]);
    expect(await main.files()).toEqual(before);
    const fix = await main.rope(["doctor", "--fix", "--json"]);
    const actual = DoctorReportSchema.parse(json(fix));
    expect(actual.changed.length).toBeGreaterThan(0);
    expect(actual.baseline).toMatchObject({
      checked: true,
      incomplete: false,
      skipped: 1,
    });
    expect(DoctorReportSchema.parse(json(dry)).baseline).toEqual(
      actual.baseline
    );
    expect(dry.exitCode).toBe(fix.exitCode);
  });
});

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
