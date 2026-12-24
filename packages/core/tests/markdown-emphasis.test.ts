import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bunFmtAdapter } from "../src/adapters/bun-fmt/adapter.ts";
import { rumdlAdapter } from "../src/adapters/rumdl/adapter.ts";
import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import { resolvePlan } from "../src/policy/resolve.ts";
import { changeAt } from "../src/render/diff.ts";
import { runPlan } from "../src/runner/run.ts";

const PRESET = path.join(import.meta.dir, "..", "presets", "rumdl.toml");
const ready = Bun.which("rumdl") !== null && Bun.which("bun") !== null;
const source = { kind: "default" } as const;

test.each([
  ["emphasis", "*very* odd, _quite_ odd", "_very_ odd, _quite_ odd"],
  ["strong", "__very__ odd, **quite** odd", "**very** odd, **quite** odd"],
  ["both at once", "***very*** odd", "_**very**_ odd"],
  ["emphasis in a word", "a*b*c and *d*", "a*b*c and _d_"],
  ["nested emphasis", "“_so *really* odd_”", "“_so *really* odd_”"],
  ["underscores inside emphasis", "*a_ and b_*", String.raw`_a\_ and b__`],
])(
  "the Markdown preset accepts the formatter's style of %s",
  async (_name, before, after) => {
    if (!ready) {
      console.warn("skipped: rumdl or bun is not on PATH, so neither was run");
      return;
    }
    const root = await mkdtemp(path.join(tmpdir(), "ropes-emphasis-"));
    try {
      const file = path.join(root, "a.md");
      await Bun.write(
        path.join(root, ".rumdl.toml"),
        `extends = ${JSON.stringify(PRESET)}\n`
      );
      await Bun.write(file, `# A\n\nIt is ${before}.\n`);
      const adapters = [rumdlAdapter(), bunFmtAdapter()];
      const plan = resolvePlan({
        config: {
          ...DEFAULT_CONFIG,
          include: { source, value: ["**/*.md"] },
          settings: [
            { key: "markdown.enabled", source, value: true },
            { key: "format.enabled", source, value: true },
          ],
        },
        descriptors: adapters.map((adapter) => adapter.descriptor),
        packages: [],
        paths: ["a.md"],
        root,
        selection: { kind: "workspace" },
      });
      const fixed = await runPlan(plan, adapters, { changeAt, mode: "fix" });
      expect(fixed.conflicts ?? []).toEqual([]);
      expect(await Bun.file(file).text()).toBe(`# A\n\nIt is ${after}.\n`);
      const checked = await runPlan(plan, adapters, { mode: "check" });
      expect(checked.outcome).toBe("clean");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);
