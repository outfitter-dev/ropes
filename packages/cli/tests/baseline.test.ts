import { expect, test } from "bun:test";
import { rm, symlink } from "node:fs/promises";
import path from "node:path";

import { parsePlan, parseResult } from "@ropes/core";

import { BASELINE_FILE } from "../../core/src/contracts/baseline.ts";
import { RulesBaselineReportSchema } from "../../core/src/contracts/rules-report.ts";
import {
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";
import type { Ran } from "../../core/tests/acceptance-repo.ts";
import {
  ADVISORY,
  BASE,
  BLOCKING,
  PATHS,
  RULE,
} from "./enforcement-fixture.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);
const KEY = `ast-grep/${RULE}`;

const resultOf = (ran: Ran) => {
  const parsed = parseResult(json(ran));
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.error));
  }
  return parsed.value;
};

const record = (entries: Record<string, Record<string, number>>): string =>
  `${JSON.stringify({ entries, version: 0 }, null, 2)}\n`;

test("recorded findings do not block, and a finding outside the record does", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so the baseline proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    const join = (file: string) => path.join(main.root, file);
    await Promise.all(PATHS.map((file) => Bun.write(join(file), "{}\n")));
    await Bun.write(join("rope.toml"), BASE);
    const check = (...flags: string[]) =>
      runEntry(ROPE, ["check", ...PATHS, ...flags], main.root);
    const unrecorded = await check();
    expect(unrecorded.exitCode).toBe(1);

    // Both old findings are recorded, so the run is clean and says why.
    await Bun.write(
      join(BASELINE_FILE),
      record({ [ADVISORY]: { [KEY]: 1 }, [BLOCKING]: { [KEY]: 1 } })
    );
    const before = await main.files();
    const held = await check("--json");
    expect(held.exitCode).toBe(0);
    const result = resultOf(held);
    expect(result.baseline).toEqual({ fixed: 0, held: 2, over: [] });
    const findings = result.steps.flatMap((step) => step.findings);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.enforcement).toEqual({
      level: "advisory",
      source: { file: BASELINE_FILE, key: KEY, kind: "file" },
    });
    const text = await check();
    expect(text.stdout).toContain("(advisory, recorded)");
    expect(text.stdout).toContain(
      `2 findings recorded in ${BASELINE_FILE} do not block.`
    );
    expect(text.stdout).toContain("No blocking findings. Exit code 0.");
    expect(await main.files()).toEqual(before);

    // `explain` shows the record and the plan `check` ran.
    const explained = await runEntry(
      ROPE,
      ["explain", ...PATHS, "--json"],
      main.root
    );
    const plan = parsePlan(json(explained));
    if (!plan.ok) {
      throw new Error(JSON.stringify(plan.error));
    }
    expect(plan.value).toEqual(result.plan);
    expect(plan.value.baseline?.file).toBe(BASELINE_FILE);
    expect(
      plan.value.paths.find((entry) => entry.path === ADVISORY)?.baseline
    ).toEqual({ [KEY]: 1 });
    const shown = await runEntry(ROPE, ["explain", ADVISORY], main.root);
    expect(shown.stdout).toContain(`Recorded findings: ${BASELINE_FILE}`);
    expect(shown.stdout).toContain(
      `recorded: up to 1 of ${KEY} does not block`
    );

    // A finding in a file the record does not name is new, and blocks.
    await Bun.write(join(BASELINE_FILE), record({ [ADVISORY]: { [KEY]: 1 } }));
    const fresh = await check("--json");
    expect(fresh.exitCode).toBe(1);
    const mixed = resultOf(fresh).steps.flatMap((step) => step.findings);
    expect(
      mixed.find((finding) => finding.path === ADVISORY)?.enforcement?.level
    ).toBe("advisory");
    expect(
      mixed.find((finding) => finding.path === BLOCKING)?.enforcement
    ).toBeUndefined();

    // A fixed finding leaves the record loose, which is said and blocks nothing.
    await Bun.write(
      join(ADVISORY),
      '{ "extends": "../../tsconfig.base.json" }\n'
    );
    await Bun.write(join("tsconfig.base.json"), "{}\n");
    await Bun.write(
      join(BASELINE_FILE),
      record({ [ADVISORY]: { [KEY]: 1 }, [BLOCKING]: { [KEY]: 1 } })
    );
    const loose = await check();
    expect(loose.exitCode).toBe(0);
    expect(loose.stdout).toContain(
      `1 recorded finding is fixed, so ${BASELINE_FILE} can be lowered.`
    );

    // A record this Ropes cannot read stops the run. It is never a pass.
    await Bun.write(join(BASELINE_FILE), '{"version":7,"entries":{}}\n');
    const unknown = await check();
    expect(unknown.exitCode).toBe(2);
    expect(unknown.stderr).toContain(
      `${BASELINE_FILE}: this Ropes reads version 0`
    );
  });
});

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
    await Bun.write(join("rope.toml"), BASE);
    const run = (...args: string[]) => runEntry(ROPE, args, main.root);
    const before = await main.files();

    // A preview shows the record and writes nothing.
    const preview = await run("rules", "baseline");
    expect(preview.exitCode).toBe(0);
    expect(preview.stdout).toContain(
      `${BASELINE_FILE} would hold 1 finding in 1 file.`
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
    });
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(
      record({ [BLOCKING]: { [KEY]: 1 } })
    );
    const tidy = await run("check", BASELINE_FILE);
    expect(tidy.exitCode).toBe(0);

    // A rule waiting on a deadline is advisory, and its record stays.
    const kept = await Bun.file(join(BASELINE_FILE)).text();
    await Bun.write(
      join("rope.toml"),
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

    const adopt = await run("rules", "adopt", "--accept-new");
    expect(adopt.exitCode).toBe(2);
    const paths = await run("rules", "baseline", ADVISORY);
    expect(paths.exitCode).toBe(2);
    const stray = await run("check", "--accept-new");
    expect(stray.exitCode).toBe(2);
  });
});
