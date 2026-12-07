import { expect, test } from "bun:test";
import { rm, symlink } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE } from "../../core/src/contracts/baseline.ts";
import { DoctorReportSchema } from "../../core/src/contracts/doctor.ts";
import {
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";
import { ADVISORY, BASE, BLOCKING, RULE } from "./enforcement-fixture.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);
const KEY = `ast-grep/${RULE}`;
const GONE = "packages/gone/tsconfig.json";

const record = (entries: Record<string, Record<string, number>>): string =>
  `${JSON.stringify({ entries, version: 0 }, null, 2)}\n`;

test("doctor names a loose record, and --fix lowers what the plan confirms", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so the doctor baseline proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    const join = (file: string) => path.join(main.root, file);
    await Bun.write(join("rope.toml"), BASE);
    // One finding is fixed, one stays, and one recorded file is gone.
    await Bun.write(
      join(ADVISORY),
      '{ "extends": "../../tsconfig.base.json" }\n'
    );
    await Bun.write(join("tsconfig.base.json"), "{}\n");
    await Bun.write(join(BLOCKING), "{}\n");
    const loose = record({
      [ADVISORY]: { [KEY]: 1 },
      [BLOCKING]: { [KEY]: 1 },
      [GONE]: { [KEY]: 1 },
    });
    await Bun.write(join(BASELINE_FILE), loose);
    const run = (...args: string[]) => runEntry(ROPE, args, main.root);

    // Without --fix no check runs: only the missing file is known.
    const looked = await run("doctor", "--json");
    expect(DoctorReportSchema.parse(json(looked)).baseline).toMatchObject({
      checked: false,
      dropped: [GONE],
      lowered: 0,
      written: false,
    });
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(loose);

    const dry = await run("doctor", "--fix", "--dry-run", "--json");
    const previewed = DoctorReportSchema.parse(json(dry));
    expect(previewed.baseline).toMatchObject({
      checked: true,
      dropped: [GONE],
      lowered: 1,
      skipped: 0,
      written: false,
    });
    expect(previewed.changed).toContain(BASELINE_FILE);
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(loose);

    const fixed = await run("doctor", "--fix");
    expect(fixed.stdout).toContain(`Record ${BASELINE_FILE}`);
    expect(fixed.stdout).toContain("1 finding no longer reported, taken out");
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(
      record({ [BLOCKING]: { [KEY]: 1 } })
    );

    // A record Ropes must not write is left alone, and that is not a pass.
    await rm(join(BASELINE_FILE));
    await Bun.write(join("elsewhere.json"), record({}));
    await symlink(join("elsewhere.json"), join(BASELINE_FILE));
    const linked = await run("doctor", "--fix", "--json");
    expect(linked.exitCode).toBe(2);
    expect(DoctorReportSchema.parse(json(linked)).baseline?.problem).toContain(
      "is a link"
    );

    // A link that leads nowhere reads as no record, so doctor says so.
    await rm(join("elsewhere.json"));
    const [plain, repair] = await Promise.all([
      run("doctor", "--json"),
      run("doctor", "--fix", "--dry-run", "--json"),
    ]);
    for (const dangling of [plain, repair]) {
      expect(dangling.exitCode).toBe(2);
      expect(
        DoctorReportSchema.parse(json(dangling)).baseline?.problem
      ).toContain("leads to no file");
    }

    // A repository with no record gets none from doctor.
    await rm(join(BASELINE_FILE));
    const none = await run("doctor", "--fix", "--json");
    expect(DoctorReportSchema.parse(json(none)).baseline).toBeUndefined();
    expect(await Bun.file(join(BASELINE_FILE)).exists()).toBe(false);
  });
});

test("doctor keeps the record of a file a sparse checkout holds back", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so the sparse checkout proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    const join = (file: string) => path.join(main.root, file);
    const git = async (...args: string[]) => {
      const child = Bun.spawn(["git", "-C", main.root, ...args], {
        stderr: "ignore",
        stdout: "ignore",
      });
      expect(await child.exited).toBe(0);
    };
    await Bun.write(join("rope.toml"), BASE);
    await Bun.write(join(BLOCKING), "{}\n");
    const kept = record({ [BLOCKING]: { [KEY]: 1 } });
    await Bun.write(join(BASELINE_FILE), kept);
    await git("add", "--all");
    await git("commit", "--quiet", "--message", "record");
    // What a sparse checkout does to a file it leaves out.
    await git("update-index", "--skip-worktree", BLOCKING);
    await rm(join(BLOCKING));
    const run = (...args: string[]) => runEntry(ROPE, args, main.root);

    const looked = await run("doctor", "--json");
    expect(DoctorReportSchema.parse(json(looked)).baseline?.dropped).toEqual(
      []
    );
    const fixed = await run("doctor", "--fix", "--json");
    expect(DoctorReportSchema.parse(json(fixed)).baseline).toMatchObject({
      dropped: [],
      lowered: 0,
      written: false,
    });
    expect(await Bun.file(join(BASELINE_FILE)).text()).toBe(kept);

    // The mark alone holds nothing: a file that is there is checked.
    await Bun.write(
      join(BLOCKING),
      '{ "extends": "../../tsconfig.base.json" }\n'
    );
    await Bun.write(join("tsconfig.base.json"), "{}\n");
    const present = await run("doctor", "--fix", "--dry-run", "--json");
    expect(DoctorReportSchema.parse(json(present)).baseline?.lowered).toBe(1);
  });
});
