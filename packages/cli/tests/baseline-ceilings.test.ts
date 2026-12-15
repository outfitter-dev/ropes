import { expect, test } from "bun:test";
import { symlink } from "node:fs/promises";
import path from "node:path";

import { BASELINE_FILE } from "../../core/src/contracts/baseline.ts";
import { json, withFixture } from "../../core/tests/acceptance-repo.ts";

const source = "src/big.ts";
const ceiling = { "max-lines": { [source]: 800 }, version: 1 };
const rule = "oxlint/eslint(max-lines)";
const pending = [{ found: 1, path: source, recorded: 0, rule }];
const baseline = ["rules", "baseline", "--json"];

test("recording findings cannot hide regrowth after doctor retires a ceiling", async () => {
  await withFixture(async ({ main }) => {
    const file = (name: string) => path.join(main.root, name);
    const writeLines = (lines: number) =>
      Bun.write(
        file(source),
        Array.from(
          { length: lines },
          (_, i) => `export const v${i} = ${i};\n`
        ).join("")
      );
    const record = (entries: Record<string, Record<string, number>>) =>
      Bun.write(
        file(BASELINE_FILE),
        JSON.stringify({ ceilings: ceiling, entries, version: 0 })
      );
    const modules = path.resolve(import.meta.dir, "../../../node_modules");
    await symlink(modules, file("node_modules"), "dir");
    await Bun.write(file(".gitignore"), "node_modules/\n");
    await Bun.write(
      file("package.json"),
      JSON.stringify({
        devDependencies: { oxlint: "1.93.0", ultracite: "8.1.1" },
        name: "baseline-ceiling",
        private: true,
      })
    );
    await Bun.write(
      file("ropes.toml"),
      `pilot = 0
include = ["src/**/*.ts"]
[lint]
enabled = true
preset = true
[format]
enabled = false
[markdown]
enabled = false
[tools.oxlint.rules]
"max-lines" = ["error", { max = 500 }]
`
    );
    await Bun.write(
      file("oxlint.config.ts"),
      `import { defineConfig } from "oxlint";

import preset from "./.ropes/generated/oxlint.ts";

export default defineConfig({ extends: [preset], options: { typeAware: false } });
`
    );
    await writeLines(800);
    await record({});
    const initial = await main.rope(["doctor", "--fix"]);
    expect(initial.exitCode).toBe(0);
    await writeLines(801);
    const before = await Bun.file(file(BASELINE_FILE)).text();
    const accept = await main.rope([...baseline, "--yes", "--accept-new"]);
    expect(accept.exitCode).toBe(1);
    expect(json(accept)).toMatchObject({
      accepted: 0,
      pending,
      written: false,
    });
    expect(await Bun.file(file(BASELINE_FILE)).text()).toBe(before);

    // A count saved by an older CLI is inert until the numeric limit is removed.
    await record({ [source]: { [rule]: 1 } });
    const legacy = await main.rope(baseline);
    expect(legacy.exitCode).toBe(1);
    expect(json(legacy)).toMatchObject({ pending, written: false });
    const human = await main.rope(["rules", "baseline"]);
    expect(human.exitCode).toBe(1);
    expect(human.stdout).toContain("stores counts for 1 finding in 1 file");
    expect(human.stdout).toContain(
      `${source}: 1 of ${rule}, and the record allows 0`
    );
    expect(human.stdout).toContain("numeric ceiling");
    await writeLines(500);
    const retire = await main.rope([...baseline, "--yes"]);
    expect(retire.exitCode).toBe(0);
    expect(json(retire)).toMatchObject({
      lowered: 1,
      unconfirmed: 1,
      written: true,
    });
    const lowered = await main.rope(["doctor", "--fix"]);
    expect(lowered.exitCode).toBe(0);
    await writeLines(501);
    const again = await main.rope(["check", "--json"]);
    expect(again.exitCode).toBe(1);
    expect(again.stdout).toContain("eslint(max-lines)");
  });
}, 30_000);
