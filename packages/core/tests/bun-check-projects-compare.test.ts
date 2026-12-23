import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { otherProject } from "../src/adapters/bun-check/migrate/typescript-compiler/project.ts";
import { runCompare } from "../src/commands/compare.ts";
import { renderCompare } from "../src/render/compare.ts";
import { fixtureGit } from "./acceptance-repo.ts";
import {
  CORE,
  configFor,
  deps,
  missingOverride,
  projectsTest,
  SHARED,
  STORE,
  write,
} from "./bun-check-projects-fixture.ts";

/** The type check's rows, in project order. */
const ofCheck = <
  Row extends {
    readonly adapter: string;
    readonly project?: string | undefined;
  },
>(
  rows: readonly Row[]
): Row[] =>
  rows
    .filter(({ adapter }) => adapter === "bun-check")
    .toSorted((left, right) =>
      (left.project ?? "").localeCompare(right.project ?? "")
    );

test("a named variant config still finds its unnamed siblings", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-variant-"));
  try {
    const present = ["tsconfig.app.json", "tsconfig.test.json", "src/app.ts"];
    await Promise.all(present.map((file) => write(root, file, "{}")));
    const named = (...files: string[]) =>
      otherProject(root, "tsconfig.app.json", present, [], undefined, files);
    expect(await named("tsconfig.app.json")).toBe("tsconfig.test.json");
    expect(
      await named("tsconfig.app.json", "tsconfig.test.json")
    ).toBeUndefined();
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

projectsTest(
  "compare reports each named project on rows of its own",
  async (root) => {
    // Only Core requires an explicit override, so only Core's row has TS4114.
    await write(root, SHARED, missingOverride);
    const compared = await runCompare(
      { cwd: root, paths: [], requireAdapters: ["bun-check"] },
      deps
    );
    if (!compared.ok) {
      throw new Error(compared.error);
    }
    const { adoption, compared: files, findings } = compared.value;
    expect(
      ofCheck(files).map(({ both, project, status }) => ({
        both,
        project,
        status,
      }))
    ).toEqual([
      { both: 3, project: CORE, status: "same" },
      { both: 2, project: STORE, status: "same" },
    ]);
    expect(
      ofCheck(findings).map(({ both, project, status }) => ({
        both,
        project,
        status,
      }))
    ).toEqual([
      { both: 1, project: CORE, status: "same" },
      { both: 0, project: STORE, status: "same" },
    ]);
    expect(adoption).toEqual([
      {
        name: "bun-check",
        reason: "Nonempty file coverage compared without losses.",
        status: "covered",
      },
    ]);
    expect(renderCompare(compared.value)).toContain(
      `bun for ${STORE} beside tsc: the same 0 findings on 2 files.`
    );
  }
);

projectsTest(
  "compare runs the native compiler on the named project, not the root",
  async (root) => {
    await fixtureGit(root, "rm", "--quiet", "-f", STORE);
    await write(root, "ropes.toml", configFor([CORE]));
    const record = path.join(root, "tsc-args.txt");
    const fake = path.join(root, "node_modules/.bin/tsc");
    await write(
      root,
      "node_modules/.bin/tsc",
      `#!/bin/sh\necho "$@" >> '${record}'\n`
    );
    await Bun.$`chmod +x ${fake}`;
    await runCompare({ cwd: root, paths: [] }, deps);
    // Coverage lists files only; the diagnostic run is the one with --listFiles.
    const recorded = await Bun.file(record).text();
    const runs = recorded
      .split("\n")
      .filter((line) => line.endsWith("--listFiles"));
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.every((line) => line.startsWith(`-p ${CORE} --noEmit`))).toBe(
      true
    );
  },
  { shellScript: true }
);
