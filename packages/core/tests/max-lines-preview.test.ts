import { expect, test } from "bun:test";
import { rename, rm, symlink } from "node:fs/promises";
import path from "node:path";

import { doctor } from "../src/index.ts";
import { linesOf, maxLinesRepo } from "./max-lines-fixture.ts";

const baseline = ".ropes/baseline.json";
const generated = ".ropes/generated/oxlint.ts";
const file = "src/big.ts";
const snapshot = (root: string) =>
  Promise.all(
    [baseline, generated, file].map((p) => Bun.file(path.join(root, p)).text())
  );

const repair = async (root: string, dryRun: boolean) => {
  const result = await doctor({ cwd: root, dryRun, fix: true, paths: [] });
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
};

for (const { stale, lines } of [
  { lines: 700, stale: false },
  { lines: 190, stale: true },
]) {
  test(`doctor previews every file changed by a ceiling drop from 800 to ${lines}`, async () => {
    const root = await maxLinesRepo({
      ceilings: { [file]: 800 },
      sources: { [file]: linesOf(800) },
    });
    try {
      await repair(root, false);
      if (stale) {
        await Bun.write(path.join(root, generated), "// stale\n");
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
      expect(applied.changed).toEqual([generated, baseline]);
      expect(preview.changed).toEqual(applied.changed);
      expect(preview.diff).toBe(applied.diff);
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
