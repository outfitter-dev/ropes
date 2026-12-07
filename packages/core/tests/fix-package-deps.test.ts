import { expect, test } from "bun:test";
import { lstat, symlink } from "node:fs/promises";
import path from "node:path";

import type { StepOutcome } from "../src/adapters/adapter.ts";
import type { FileInput } from "../src/adapters/batch.ts";
import { withCopy } from "../src/commands/scratch.ts";
import { FixReportSchema } from "../src/contracts/fix.ts";
import type { FixReport } from "../src/contracts/fix.ts";
import { FINDINGS, FIXED, PASSED } from "./fake-adapter.ts";
import { BASE, snapshot, withRepo } from "./repo-bench.ts";
import type { Tree } from "./repo-bench.ts";

const APP_MODULES = "packages/app/node_modules";

const TREE: Tree = {
  ...BASE,
  "a.md": "# A\n\nTODO one\n",
  "packages/app/docs/b.md": "# B\nTODO two\n",
  [`${APP_MODULES}/dep/README.md`]: "TODO dep\n",
  [`${APP_MODULES}/dep/rule.txt`]: "DONE",
};

const rewrite = async (input: FileInput): Promise<StepOutcome> => {
  const file = Bun.file(path.join(input.root, input.path));
  const before = await file.text();
  const after = before.replaceAll("TODO", "DONE");
  await Bun.write(file, after);
  return after === before ? PASSED : FIXED;
};

/** A fixer that only works when a package's own dependency is there. */
const withDep = async (input: FileInput): Promise<StepOutcome> => {
  const rule = Bun.file(path.join(input.root, APP_MODULES, "dep/rule.txt"));
  const found = await rule.exists();
  return found ? await rewrite(input) : FINDINGS;
};

const reportOf = (output: string | undefined): FixReport =>
  FixReportSchema.parse(JSON.parse(output ?? "null"));

const ignoreModules = async (root: string) => {
  Bun.spawnSync(["git", "init", "-q"], { cwd: root });
  await Bun.write(path.join(root, ".gitignore"), "node_modules\n");
};

test("a dry run reads a package's own dependencies, as a real fix does", async () => {
  await withRepo(TREE, { fix: withDep }, async ({ root, run }) => {
    await ignoreModules(root);
    const before = await snapshot(root);
    const preview = await run("fix", [], { dryRun: true, json: true });
    expect(await snapshot(root)).toEqual(before);
    const applied = await run("fix", [], { json: true });
    const dry = reportOf(preview.output);
    const real = reportOf(applied.output);
    expect(preview.exitCode).toBe(0);
    expect(dry.changed).toEqual(["a.md", "packages/app/docs/b.md"]);
    expect(dry.result).toEqual(real.result);
    expect(dry.diff).toBe(real.diff);
  });
});

test("a dry run links a package's dependencies and does not copy them", async () => {
  const seen: boolean[] = [];
  const look = async (input: FileInput): Promise<StepOutcome> => {
    const found = await lstat(path.join(input.root, APP_MODULES));
    seen.push(found.isSymbolicLink());
    return PASSED;
  };
  await withRepo(TREE, { fix: look }, async ({ root, run }) => {
    await ignoreModules(root);
    await run("fix", [], { dryRun: true, json: true });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
  });
});

test("a dry run never writes through a link into a package's dependencies", async () => {
  await withRepo(TREE, { fix: rewrite }, async ({ root, run }) => {
    await ignoreModules(root);
    await symlink(
      "../node_modules/dep/README.md",
      path.join(root, "packages/app/docs/shared.md")
    );
    const dep = Bun.file(path.join(root, APP_MODULES, "dep/README.md"));
    const preview = await run("fix", [], { dryRun: true, json: true });
    expect(await dep.text()).toBe("TODO dep\n");
    expect(reportOf(preview.output).changed).toContain(
      "packages/app/docs/shared.md"
    );
  });
});

test("a preview input keeps its package's folder real, whichever separator names it", async () => {
  const seen: boolean[] = [];
  await withRepo(TREE, {}, async ({ root }) => {
    await ignoreModules(root);
    for (const named of [`${APP_MODULES}/dep`, "packages\\app\\node_modules"]) {
      // eslint-disable-next-line no-await-in-loop -- one copy at a time
      await withCopy(
        { root, vcsRoot: root },
        [],
        async (copy) => {
          const found = await lstat(path.join(copy, APP_MODULES));
          seen.push(found.isSymbolicLink());
        },
        [{ directory: true, path: named, source: path.join(root, APP_MODULES) }]
      ).catch(() => seen.push(false));
    }
  });
  expect(seen).toEqual([false, false]);
});
