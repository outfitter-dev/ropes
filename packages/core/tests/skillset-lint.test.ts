import { expect, test } from "bun:test";
import { rename, rm, symlink } from "node:fs/promises";
import path from "node:path";

import { explain } from "../src/index.ts";
import {
  ALPHA,
  BETA,
  envelope,
  finding,
  printed,
  WORKSPACE,
  withWorkspace,
} from "./skillset-lint-fixture.ts";

/** Why a run could not start. */
const refusal = async (running: Promise<unknown>): Promise<string> => {
  try {
    await running;
  } catch (error) {
    return String(error);
  }
  return "";
};

test("a clean workspace passes, and lint is started once for all of it", async () => {
  await withWorkspace(WORKSPACE, printed(envelope()), async (bench) => {
    const result = await bench.run();
    expect(result).toEqual({
      code: 0,
      files: { [ALPHA]: "passed", [BETA]: "passed", "skillset.yaml": "passed" },
      findings: [],
      reasons: [],
    });
    expect(await bench.starts()).toEqual([
      ["check", "--only", "lint", "--json", "--root", bench.root],
    ]);
  });
});

test("warnings stay visible and do not block, and errors keep their rule and order", async () => {
  const warned = envelope(
    "passed",
    { findings: [finding("warning", BETA)] },
    { warnings: 1 }
  );
  await withWorkspace(WORKSPACE, printed(warned), async ({ run }) => {
    expect(await run()).toMatchObject({
      code: 0,
      findings: [`${BETA}:6 warning skill/bash-chain advisory`],
    });
  });
  const blocked = envelope(
    "blocked",
    {
      findings: [
        finding("error", BETA, "skill/z", 9),
        finding("error", BETA, "skill/a", 2),
        finding("warning", undefined, "plugin/skill-count"),
      ],
      unrecognized: [
        { code: "x.unmapped", message: "x", path: ALPHA, severity: "error" },
      ],
    },
    { errors: 3, warnings: 1 }
  );
  await withWorkspace(WORKSPACE, printed(blocked), async ({ run }) => {
    expect(await run()).toMatchObject({
      code: 1,
      findings: [
        "skillset.yaml:1 warning plugin/skill-count advisory",
        `${ALPHA}:1 error x.unmapped blocking`,
        `${BETA}:9 error skill/z blocking`,
        `${BETA}:2 error skill/a blocking`,
      ],
    });
  });
});

test("an unfinished rule is incomplete, and what was found is kept", async () => {
  const unfinished = envelope(
    "incomplete",
    {
      coverage: [
        { ruleId: "skill/a", skipped: [], state: "ran" },
        { ruleId: "skill/b", skipped: [], state: "incomplete" },
      ],
      findings: [finding("error", BETA)],
    },
    { errors: 1, rulesIncomplete: 1 }
  );
  await withWorkspace(WORKSPACE, printed(unfinished), async (bench) => {
    const result = await bench.run();
    expect(result.code).toBe(2);
    expect(result.findings).toHaveLength(1);
    expect(result.reasons.join(",")).toContain("1 Skillset lint rule");
    expect(await bench.starts()).toHaveLength(1);
  });
});

test.each([
  ["0.31.0", false],
  ["0.34.0", false],
  ["0.35.0-next.2", false],
  ["0.35.0-next.3", true],
  ["0.35.0", true],
  ["0.36.1", true],
  ["1.0.0", false],
  ["skillset 0.35.0", false],
])("version %s of the tool is accepted: %p", async (version, accepted) => {
  const engine = { ...printed(envelope()), version };
  await withWorkspace(WORKSPACE, engine, async (bench) => {
    const { code } = await bench.run();
    expect(code).toBe(accepted ? 0 : 2);
    expect(await bench.starts()).toHaveLength(accepted ? 1 : 0);
  });
});

test("a crash is incomplete and is not tried again", async () => {
  const crash = { exit: 137, stdout: "" };
  await withWorkspace(WORKSPACE, crash, async (bench) => {
    const result = await bench.run();
    expect(result.code).toBe(2);
    expect(result.reasons.join(",")).toContain("skillset exited 137");
    expect(await bench.starts()).toHaveLength(1);
  });
});

test("a finding in a file that was not selected is incomplete and named", async () => {
  const blocked = envelope(
    "blocked",
    { findings: [finding("error", "lint/acme/skillset.lint-package.json")] },
    { errors: 1 }
  );
  await withWorkspace(WORKSPACE, printed(blocked), async ({ run }) => {
    const result = await run();
    expect(result.code).toBe(2);
    expect(result.reasons.join(",")).toContain(
      "lint/acme/skillset.lint-package.json"
    );
  });
});

test("any changed or deleted file has the whole workspace judged", async () => {
  await withWorkspace(WORKSPACE, printed(envelope()), async (bench) => {
    await rm(path.join(bench.root, "notes.txt"));
    const result = await bench.run({ changes: "uncommitted" });
    expect(result.code).toBe(0);
    expect(Object.keys(result.files)).toEqual(["skillset.yaml", ALPHA, BETA]);
    expect(await bench.starts()).toHaveLength(1);
  });
});

test("a missing manifest still leaves a step", async () => {
  const { "skillset.yaml": _manifest, ...rest } = WORKSPACE;
  const { [ALPHA]: _alpha, [BETA]: _beta, ...none } = rest;
  // What the tool answers when it cannot read the workspace.
  const unread = {
    ...envelope("blocked", {}),
    data: {},
    diagnostics: [{ message: "no skillset.yaml here", severity: "error" }],
  };
  const engine = { exit: 1, stdout: JSON.stringify(unread) };
  for (const files of [rest, none]) {
    // One temporary repository at a time.
    // oxlint-disable-next-line no-await-in-loop
    await withWorkspace(files, engine, async ({ run }) => {
      const result = await run();
      expect(result.code).toBe(2);
      expect(result.files).toMatchObject({ "skillset.yaml": "incomplete" });
      expect(result.reasons.join(",")).toContain("no skillset.yaml here");
    });
  }
});

test("deleting every file the tool reads is not a clean change", async () => {
  const engine = { exit: 1, stdout: "" };
  await withWorkspace(WORKSPACE, engine, async (bench) => {
    await Promise.all(
      [".skillset", "skillset.yaml"].map((gone) =>
        rm(path.join(bench.root, gone), { recursive: true })
      )
    );
    const result = await bench.run({ changes: "uncommitted" });
    expect(result.code).toBe(2);
    expect(result.files).toEqual({ "skillset.yaml": "incomplete" });
    expect(await bench.starts()).toHaveLength(1);
  });
});

test("a manifest that links out of the repository stops the run", async () => {
  await withWorkspace(WORKSPACE, printed(envelope()), async (bench) => {
    const manifest = path.join(bench.root, "skillset.yaml");
    const outside = path.join(bench.root, "../shared.yaml");
    await rename(manifest, outside);
    await symlink(outside, manifest);
    const reason = "skillset.yaml links to a file outside the repository";
    // The tool reads the manifest even when only a skill was named.
    expect(await refusal(bench.run({ paths: [ALPHA] }))).toContain(reason);
    // With no skill selected either, nothing else would leave a step.
    await rm(path.join(bench.root, ".skillset"), { recursive: true });
    expect(await refusal(bench.run())).toContain(reason);
    expect(await bench.starts()).toEqual([]);
  });
});

test("a manifest that links inside the repository starts lint when named", async () => {
  await withWorkspace(WORKSPACE, printed(envelope()), async (bench) => {
    const manifest = path.join(bench.root, "skillset.yaml");
    await rename(manifest, path.join(bench.root, "shared.yaml"));
    await symlink("shared.yaml", manifest);
    const request = { paths: ["skillset.yaml"] };
    const { code, files } = await bench.run(request);
    expect([code, files["skillset.yaml"]]).toEqual([0, "passed"]);
    // Other checks still see the file that the link leads to.
    const plan = await explain({ cwd: bench.root, ...request });
    expect(
      plan.ok ? plan.value.plan.paths.map((entry) => entry.path) : plan.error
    ).toEqual(["skillset.yaml", "shared.yaml"]);
    expect(await bench.starts()).toHaveLength(1);
    // A staged check vouches for one index entry, which a link does not hold.
    expect(
      await refusal(bench.run({ ...request, requireStaged: true }))
    ).toContain("through a link: skillset.yaml");
  });
});

test("without the switch the tool is never started", async () => {
  const files = {
    ...WORKSPACE,
    "ropes.toml": "pilot = 0\n[markdown]\nenabled = false\npreset = false\n",
  };
  await withWorkspace(files, { exit: 1, stdout: "" }, async (bench) => {
    const { code } = await bench.run();
    expect(code).toBe(0);
    expect(await bench.starts()).toEqual([]);
    // Nor is its manifest special: naming a missing one is an error.
    await rm(path.join(bench.root, "skillset.yaml"));
    expect(await refusal(bench.run({ paths: ["skillset.yaml"] }))).toContain(
      "skillset.yaml does not exist"
    );
  });
});
