import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { otherProject } from "../src/adapters/bun-check/migrate/typescript-compiler/project.ts";
import { runCompare } from "../src/commands/compare.ts";
import { fixtureGit } from "./acceptance-repo.ts";
import {
  CORE,
  configFor,
  deps,
  projectsTest,
  STORE,
  write,
} from "./bun-check-projects-fixture.ts";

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
  "compare refuses several projects rather than merge them into one row",
  async (root) => {
    const compared = await runCompare({ cwd: root, paths: [] }, deps);
    expect(compared.ok ? "unexpected success" : compared.error).toContain(
      "one project per adapter"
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
