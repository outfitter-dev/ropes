import { expect, test } from "bun:test";
import path from "node:path";

import {
  generatedAt,
  treeEntries,
} from "../../core/src/commands/cleanup/git.ts";
import { CleanupReportSchema } from "../../core/src/contracts/cleanup.ts";
import {
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";
import { accepted, args, commit, CONFIG } from "./cleanup-fixture.ts";

const ROPE = new URL("../src/cli.ts", import.meta.url);
const WIDER = CONFIG.replace(
  'include = ["**/tsconfig.json"]',
  'include = ["**/tsconfig.json", "**/*.md"]'
);

test("generated marks are read from the commit, not the working tree", async () => {
  await withFixture(async ({ main }) => {
    await Bun.write(
      path.join(main.root, ".gitattributes"),
      "gen/** linguist-generated\ngen/keep.md -linguist-generated\n"
    );
    await Bun.write(path.join(main.root, "gen/a.md"), "# A\n");
    await Bun.write(path.join(main.root, "gen/keep.md"), "# Keep\n");
    const marked = await commit(main.root);
    await Bun.write(path.join(main.root, ".gitattributes"), "");
    const cleared = await commit(main.root);
    const at = async (revision: string) => [
      ...(await generatedAt(
        path.join(main.root, "gen"),
        revision,
        await treeEntries(main.root, revision)
      )),
    ];
    expect(await at(marked)).toEqual(["gen/a.md"]);
    expect(await at(cleared)).toEqual([]);
  });
});

test("a comparison leaves out generated files and refuses one in the accepted scope", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so cleanup proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    const policy = await accepted(main.root, undefined, WIDER);
    await Bun.write(path.join(main.root, "gen/out.md"), "# Out\n");
    await Bun.write(path.join(main.root, "docs/in.md"), "# In\n");
    await Bun.write(
      path.join(main.root, ".gitattributes"),
      "gen/** linguist-generated\n"
    );
    const first = await commit(main.root);
    const invoke = (parent: string, candidate: string) =>
      runEntry(
        ROPE,
        ["explain", ...args(policy.approved, parent, candidate)],
        main.root
      );
    const planned = await invoke(policy.approved, first);
    expect(planned.exitCode).toBe(0);
    const report = CleanupReportSchema.parse(json(planned));
    const paths = report.scans.candidate.plan.paths.map((entry) => entry.path);
    expect(paths).toContain("docs/in.md");
    expect(paths).not.toContain("gen/out.md");
    await Bun.write(
      path.join(main.root, ".gitattributes"),
      "gen/** linguist-generated\na/tsconfig.json linguist-generated\n"
    );
    const hidden = await commit(main.root);
    const refused = await invoke(first, hidden);
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain(
      "a/tsconfig.json has incomplete migration coverage. Its commit marks it as generated"
    );
  });
}, 30_000);

test("a marked file the plan still checks stays in the comparison", async () => {
  if (Bun.which("ast-grep") === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so cleanup proof did not run"
    );
    return;
  }
  await withFixture(async ({ main }) => {
    await Bun.write(path.join(main.root, "tsconfig.json"), "{}\n");
    const policy = await accepted(
      main.root,
      undefined,
      `${CONFIG}[typescript]\npreset = true\n`
    );
    await Bun.write(
      path.join(main.root, ".gitattributes"),
      "/tsconfig.json linguist-generated\n"
    );
    const marked = await commit(main.root);
    const planned = await runEntry(
      ROPE,
      ["explain", ...args(policy.approved, policy.approved, marked)],
      main.root
    );
    expect(planned.stderr).toBe("");
    expect(planned.exitCode).toBe(0);
    const report = CleanupReportSchema.parse(json(planned));
    expect(
      report.scans.candidate.plan.paths.map((entry) => entry.path)
    ).toContain("tsconfig.json");
  });
}, 30_000);
