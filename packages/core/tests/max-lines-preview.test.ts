import { expect, test } from "bun:test";
import { rename, rm, symlink } from "node:fs/promises";
import path from "node:path";

import { managedAdapter } from "../src/adapters/managed.ts";
import { createCommands } from "../src/commands/registry.ts";
import { DoctorReportSchema } from "../src/contracts/doctor.ts";
import { doctor } from "../src/index.ts";
import { fakeAdapter } from "./fake-adapter.ts";
import { linesOf, maxLinesRepo } from "./max-lines-fixture.ts";

const baseline = ".ropes/baseline.json";
const generated = ".ropes/generated/oxlint.ts";
const preset = ".ropes/generated/presets/oxlint.ts";
const file = "src/big.ts";
const snapshot = (root: string) =>
  Promise.all(
    [baseline, generated, file, preset].map((p) =>
      Bun.file(path.join(root, p)).text()
    )
  );

const repair = async (root: string, dryRun: boolean) => {
  const result = await doctor({ cwd: root, dryRun, fix: true, paths: [] });
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
};

for (const { stale, lines } of [
  { lines: 700, stale: undefined },
  { lines: 190, stale: generated },
  { lines: 600, stale: preset },
]) {
  test(`doctor previews every file changed by a ceiling drop from 800 to ${lines}`, async () => {
    const root = await maxLinesRepo({
      ceilings: { [file]: 800 },
      sources: { [file]: linesOf(800) },
    });
    try {
      await repair(root, false);
      if (stale !== undefined) {
        await Bun.write(path.join(root, stale), "// stale\n");
      }
      await Bun.write(path.join(root, file), linesOf(lines));
      const before = await snapshot(root);
      const preview = await repair(root, true);
      expect(await snapshot(root)).toEqual(before);
      expect(preview.baseline).toMatchObject({
        checked: true,
        incomplete: false,
        written: false,
      });
      const applied = await repair(root, false);
      expect(applied.baseline?.written).toBe(true);
      const expected =
        stale === preset
          ? [generated, preset, baseline]
          : [generated, baseline];
      expect(applied.changed).toEqual(expected);
      expect(preview.changed).toEqual(applied.changed);
      expect(preview.diff).toBe(applied.diff);
      const headers = preview.diff
        .split("\n")
        .filter((line) => line.startsWith("--- a/"));
      expect(headers).toEqual(expected.map((p) => `--- a/${p}`));
      if (stale === generated) {
        expect(preview.diff).not.toContain("max: 800");
      }
      const after = await snapshot(root);
      expect(after[2]).toBe(before[2]);
      if (lines > 200) {
        expect(after[1]).toContain(`max: ${lines}`);
      } else {
        expect(after[1]).not.toContain(file);
      }
      const again = await repair(root, true);
      expect(again.changed).toEqual([]);
      expect(await snapshot(root)).toEqual(after);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
}

test("a copied record cannot bypass the checkout's baseline link guard", async () => {
  const root = await maxLinesRepo({
    ceilings: { [file]: 800 },
    sources: { [file]: linesOf(800) },
  });
  try {
    await repair(root, false);
    await Bun.write(path.join(root, file), linesOf(700));
    const record = path.join(root, baseline);
    const held = path.join(root, "held.json");
    // An absolute link becomes a regular file in the disposable copy.
    await rename(record, held);
    await symlink(held, record);
    const before = await snapshot(root);
    const preview = await repair(root, true);
    expect(preview.baseline?.problem).toContain("a link");
    expect(preview.baseline?.written).toBe(false);
    expect(preview.changed).toEqual([]);
    expect(await snapshot(root)).toEqual(before);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("an unparsable source cannot lower an active limit in a preview", async () => {
  const root = await maxLinesRepo({
    ceilings: { [file]: 800 },
    sources: { [file]: linesOf(800) },
  });
  try {
    await repair(root, false);
    await Bun.write(path.join(root, file), "export const = ;\n");
    const before = await snapshot(root);
    const preview = await repair(root, true);
    expect(preview.baseline).toMatchObject({
      checked: true,
      lowered: 0,
      written: false,
    });
    expect(preview.changed).toEqual([]);
    expect(preview.diff).toBe("");
    expect(await snapshot(root)).toEqual(before);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("a count-only change needs the same number of setup passes as a stable record", async () => {
  const root = await maxLinesRepo({
    ceilings: { [file]: 800 },
    sources: { [file]: linesOf(800) },
  });
  try {
    const kept = ".ropes/generated/notes.toml";
    await Bun.write(path.join(root, "ropes.toml"), "pilot = 0\n");
    await Bun.write(path.join(root, kept), "width = 80\n");
    let calls = 0;
    const notes = managedAdapter({
      enabledBy: "markdown.preset",
      files: [
        {
          path: kept,
          want: () => {
            calls += 1;
            return Promise.resolve({ ok: true, text: "width = 80\n" });
          },
        },
      ],
      id: "notes-preset",
      maxLines: { max: 200, skipBlankLines: false, skipComments: false },
      preset: "notes",
    });
    const command = createCommands({
      adapters: () => [notes, fakeAdapter({})],
    }).doctor;
    if (command === undefined) {
      throw new Error("missing doctor");
    }
    const count = async (gone: boolean, dryRun: boolean) => {
      await Bun.write(
        path.join(root, baseline),
        JSON.stringify({
          ceilings: { "max-lines": { [file]: 800 }, version: 1 },
          entries: gone ? { "removed.md": { "fake/fake/rule": 1 } } : {},
          version: 0,
        })
      );
      calls = 0;
      const response = await command({
        cwd: root,
        dryRun,
        fix: true,
        json: true,
        paths: [],
      });
      const report = DoctorReportSchema.parse(
        JSON.parse(response.output ?? "")
      );
      expect(report.changed).toEqual(gone ? [baseline] : []);
      expect(report.baseline?.written).toBe(gone && !dryRun);
      expect(calls).toBeGreaterThan(0);
      return calls;
    };
    for (const dryRun of [true, false]) {
      const stable = await count(false, dryRun);
      expect(await count(true, dryRun)).toBe(stable);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

for (const state of [
  "current",
  "stale",
  "stale with imports",
  "stale with a link",
]) {
  test(`${state} setup can load an ignored local plugin while previewing a lower limit`, async () => {
    const root = await maxLinesRepo({
      ceilings: { [file]: 800 },
      sources: { [file]: linesOf(800) },
    });
    try {
      const config = path.join(root, "oxlint.config.ts");
      const authored = await Bun.file(config).text();
      await Bun.write(
        path.join(root, ".gitignore"),
        "node_modules/\nlocal-lint/\nalias.mjs\n"
      );
      const plugin = path.join(root, "local-lint/rules.mjs");
      const linked = state === "stale with a link";
      if (linked || state === "stale with imports") {
        await Bun.write(
          path.join(root, "local-lint/parts/rule.mjs"),
          "export default {};\n"
        );
        await Bun.write(
          plugin,
          'import rules from "./parts/rule.mjs";\nexport default { meta: { name: "local" }, rules };\n'
        );
      } else {
        await Bun.write(
          plugin,
          'export default { meta: { name: "local" }, rules: {} };\n'
        );
      }
      if (linked) {
        await symlink("local-lint/rules.mjs", path.join(root, "alias.mjs"));
      }
      const entry = linked ? "./alias.mjs" : "./local-lint/rules.mjs";
      await Bun.write(
        config,
        authored.replace(
          "extends: [preset]",
          `extends: [preset], jsPlugins: ["${entry}"]`
        )
      );
      await repair(root, false);
      await Bun.write(path.join(root, file), linesOf(700));
      if (state !== "current") {
        await Bun.write(path.join(root, generated), "// stale\n");
      }
      const before = await snapshot(root);
      const preview = await repair(root, true);
      expect(await snapshot(root)).toEqual(before);
      const applied = await repair(root, false);
      expect(applied.changed).toEqual([generated, baseline]);
      expect(applied.baseline?.incomplete).toBe(false);
      expect(preview.baseline?.incomplete).toBe(false);
      expect(preview.diff).toBe(applied.diff);
      expect(preview.changed).toEqual(applied.changed);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
}
