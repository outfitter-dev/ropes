import { expect, test } from "bun:test";
import { rm, symlink } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE } from "../../core/src/contracts/baseline.ts";
import { RulesBaselineReportSchema } from "../../core/src/contracts/rules-report.ts";
import {
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";
import { ADVISORY, BASE, BLOCKING, RULE } from "./enforcement-fixture.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);
const KEY = `ast-grep/${RULE}`;

const record = (entries: Record<string, Record<string, number>>): string =>
  `${JSON.stringify({ entries, version: 0 }, null, 2)}\n`;

test("rules baseline writes the record, and afterwards only lowers it", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so the baseline proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    const join = (file: string) => path.join(main.root, file);
    await Bun.write(join(ADVISORY), "{}\n");
    await Bun.write(join("ropes.toml"), BASE);
    const run = (...args: string[]) => runEntry(ROPE, args, main.root);
    const before = await main.files();

    // A preview shows the record and writes nothing.
    const preview = await run("rules", "baseline");
    expect(preview.exitCode).toBe(0);
    expect(preview.stdout).toContain(
      `${BASELINE_FILE} would store counts for 1 finding in 1 file.`
    );
    expect(preview.stdout).toContain("Nothing was written.");
    expect(await main.files()).toEqual(before);

    const wrote = await run("rules", "baseline", "--yes", "--json");
    expect(wrote.exitCode).toBe(0);
    expect(json(wrote)).toMatchObject({
      accepted: 1,
      action: "baseline",
      recorded: { files: 1, findings: 1 },
      written: true,
    });
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(
      record({ [ADVISORY]: { [KEY]: 1 } })
    );
    const clean = await run("check");
    expect(clean.exitCode).toBe(0);
    const again = await run("rules", "baseline", "--yes");
    expect(again.stdout).toContain("Nothing changes.");

    // A new finding stays out, and blocks, until it is asked for.
    await Bun.write(join(BLOCKING), "{}\n");
    const held = await run("rules", "baseline", "--yes");
    expect(held.exitCode).toBe(1);
    expect(held.stdout).toContain(
      `${BLOCKING}: 1 of ${KEY}, and the record allows 0`
    );
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(
      record({ [ADVISORY]: { [KEY]: 1 } })
    );
    const more = await run("rules", "baseline", "--yes", "--accept-new");
    expect(more.exitCode).toBe(0);
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(
      record({ [ADVISORY]: { [KEY]: 1 }, [BLOCKING]: { [KEY]: 1 } })
    );

    // A fixed finding and a file that is gone both leave the record.
    await Bun.write(
      join(ADVISORY),
      '{ "extends": "../../tsconfig.base.json" }\n'
    );
    await Bun.write(join("tsconfig.base.json"), "{}\n");
    await Bun.write(
      join(BASELINE_FILE),
      record({
        [ADVISORY]: { [KEY]: 1 },
        [BLOCKING]: { [KEY]: 1 },
        "packages/gone/tsconfig.json": { [KEY]: 1 },
      })
    );
    const lowered = await run("rules", "baseline", "--yes", "--json");
    expect(json(lowered)).toMatchObject({
      dropped: ["packages/gone/tsconfig.json"],
      lowered: 1,
      pending: [],
      // A shipped rule: the plan says it ran, so the lowering is confirmed.
      silent: [],
      unconfirmed: 0,
    });
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(
      record({ [BLOCKING]: { [KEY]: 1 } })
    );
    const tidy = await run("check", BASELINE_FILE);
    expect(tidy.exitCode).toBe(0);

    // A rule waiting on a deadline is advisory, and its record stays.
    const kept = await Bun.file(join(BASELINE_FILE)).text();
    await Bun.write(
      join("ropes.toml"),
      `${BASE}\n[rules.enforcement]\n"${RULE}" = "2099-01-01"\n`
    );
    const waiting = await run("rules", "baseline", "--yes", "--json");
    expect(waiting.exitCode).toBe(0);
    const report = RulesBaselineReportSchema.parse(json(waiting));
    expect(report.lowered).toBe(0);
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(kept);

    // A link at the record's path is never written through.
    await rm(join(BASELINE_FILE));
    await symlink(join("elsewhere.json"), join(BASELINE_FILE));
    const linked = await run("rules", "baseline", "--yes");
    expect(linked.exitCode).toBe(2);
    expect(linked.stderr).toContain("is a link");
    expect(await Bun.file(join("elsewhere.json")).exists()).toBe(false);

    // A file a delegate owns is never written either.
    await rm(join(BASELINE_FILE));
    await Bun.write(
      join("ropes.toml"),
      `${BASE}\n[delegates.other]\npaths = ["vendor/**"]\nconfig = ["${BASELINE_FILE}"]\n`
    );
    const owned = await run("rules", "baseline", "--yes");
    expect(owned.exitCode).toBe(2);
    expect(owned.stderr).toContain("so Ropes cannot write it");
    expect(await Bun.file(join(BASELINE_FILE)).exists()).toBe(false);
    await Bun.write(join("ropes.toml"), BASE);

    const adopt = await run("rules", "adopt", "--accept-new");
    expect(adopt.exitCode).toBe(2);
    const paths = await run("rules", "baseline", ADVISORY);
    expect(paths.exitCode).toBe(2);
    const stray = await run("check", "--accept-new");
    expect(stray.exitCode).toBe(2);
  });
});
