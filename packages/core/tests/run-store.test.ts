import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { runInspect } from "../src/commands/inspect.ts";
import {
  listRunReports,
  loadRunReport,
  runIdOf,
  saveRunReport,
} from "../src/commands/run-store.ts";
import { SCHEMA_VERSION } from "../src/contracts/plan.ts";
import type { Result } from "../src/contracts/result.ts";

const makeResult = (root: string, message: string): Result => ({
  outcome: message === "" ? "clean" : "findings",
  plan: {
    batches: [
      {
        adapter: "oxlint",
        package: ".",
        paths: ["src/a.ts"],
        tool: "oxlint",
        versionRange: "*",
        writes: false,
      },
    ],
    paths: [
      {
        package: ".",
        path: "src/a.ts",
        policy: [],
        steps: [
          {
            adapter: "oxlint",
            tool: "oxlint",
            versionRange: "*",
            writes: false,
          },
        ],
      },
    ],
    root,
    schemaVersion: SCHEMA_VERSION,
    selection: { kind: "workspace" },
  },
  schemaVersion: SCHEMA_VERSION,
  steps:
    message === ""
      ? [
          {
            adapter: "oxlint",
            findings: [],
            path: "src/a.ts",
            status: "passed",
          },
        ]
      : [
          {
            adapter: "oxlint",
            findings: [
              {
                fixable: false,
                message,
                path: "src/a.ts",
                range: { start: { column: 1, line: 1 } },
                rule: "no-console",
                severity: "error",
                source: "oxlint",
              },
            ],
            path: "src/a.ts",
            status: "findings",
          },
        ],
});

const inScratch = async (
  body: (dir: string) => Promise<void>
): Promise<void> => {
  const dir = await mkdtemp(path.join(tmpdir(), "ropes-store-"));
  try {
    await body(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

test("saveRunReport isolates concurrent worktrees, writes atomically, and enforces bounded retention", async () => {
  await inScratch(async (base) => {
    const state = path.join(base, "state");
    const wtA = path.join(base, "wt-a");
    const wtB = path.join(base, "wt-b");
    await Promise.all([
      mkdir(path.join(wtA, ".git"), { recursive: true }),
      mkdir(path.join(wtB, ".git"), { recursive: true }),
    ]);

    const env = { ROPES_STATE_HOME: state };
    const rA1 = makeResult(wtA, "first in A");
    const rA2 = makeResult(wtA, "second in A");
    const rA3 = makeResult(wtA, "third in A");
    const rB1 = makeResult(wtB, "only in B");

    const [sA1, sB1] = await Promise.all([
      saveRunReport(rA1, { env, maxRuns: 2 }),
      saveRunReport(rB1, { env, maxRuns: 2 }),
    ]);
    expect(sA1.ok).toBe(true);
    expect(sB1.ok).toBe(true);
    expect(runIdOf(rA1)).toBe(sA1.ok ? sA1.runId : "");

    const sA2 = await saveRunReport(rA2, { env, maxRuns: 2 });
    const sA3 = await saveRunReport(rA3, { env, maxRuns: 2 });
    expect(sA2.ok).toBe(true);
    expect(sA3.ok).toBe(true);

    const listedA = await listRunReports(wtA, { env });
    const listedB = await listRunReports(wtB, { env });
    expect(listedA.ok).toBe(true);
    expect(listedB.ok).toBe(true);
    if (listedA.ok && listedB.ok) {
      expect(listedA.runs.map((entry) => entry.runId)).toEqual([
        runIdOf(rA3),
        runIdOf(rA2),
      ]);
      expect(listedB.runs.map((entry) => entry.runId)).toEqual([runIdOf(rB1)]);
    }

    const latestA = await loadRunReport(wtA, "latest", { env });
    const latestB = await loadRunReport(wtB, "latest", { env });
    expect(latestA.ok && latestA.record.runId).toBe(runIdOf(rA3));
    expect(latestB.ok && latestB.record.runId).toBe(runIdOf(rB1));
    const escaped = await loadRunReport(wtA, "../escape", { env });
    expect(escaped.ok).toBe(false);
  });
});

test("saveRunReport refuses symlinks into the checkout and surfaces write-failure notices cleanly", async () => {
  await inScratch(async (base) => {
    const repo = path.join(base, "repo");
    const inside = path.join(repo, ".inside");
    const linkState = path.join(base, "state-link");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await mkdir(inside, { recursive: true });
    await symlink(inside, linkState, "dir");

    const refusedDirect = await saveRunReport(makeResult(repo, ""), {
      env: { ROPES_STATE_HOME: path.join(repo, ".state") },
    });
    expect(refusedDirect.ok).toBe(false);
    if (!refusedDirect.ok) {
      expect(refusedDirect.notice).toContain("outside the checkout");
    }

    const refusedSymlink = await saveRunReport(makeResult(repo, ""), {
      env: { ROPES_STATE_HOME: linkState },
    });
    expect(refusedSymlink.ok).toBe(false);
    if (!refusedSymlink.ok) {
      expect(refusedSymlink.notice).toContain("outside the checkout");
    }

    const readOnlyHome = path.join(base, "readonly-home");
    await mkdir(readOnlyHome, { recursive: true });
    await chmod(readOnlyHome, 0o555);
    try {
      const failed = await saveRunReport(makeResult(repo, "msg"), {
        env: { HOME: readOnlyHome },
      });
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.notice).toContain("Run report was not saved:");
      }
    } finally {
      await chmod(readOnlyHome, 0o755);
    }
  });
});

test("runInspect slices saved runs by file, rule, adapter, and plan read-only", async () => {
  await inScratch(async (base) => {
    const state = path.join(base, "state");
    const repo = path.join(base, "repo");
    await mkdir(path.join(repo, ".git"), { recursive: true });
    await Bun.write(path.join(repo, "ropes.toml"), "pilot = 0\n");

    const saved = await saveRunReport(makeResult(repo, "no console allowed"), {
      env: { ROPES_STATE_HOME: state },
    });
    expect(saved.ok).toBe(true);

    const byRule = await runInspect(
      { cwd: repo, file: "src/a.ts", rule: "no-console" },
      { env: { ROPES_STATE_HOME: state } }
    );
    expect(byRule.ok).toBe(true);
    if (byRule.ok && byRule.value.kind === "report") {
      expect(byRule.value.report.counts.findings).toBe(1);
      expect(byRule.value.report.steps[0]?.findings[0]?.message).toBe(
        "no console allowed"
      );
    }

    const planSlice = await runInspect(
      { adapter: "oxlint", cwd: repo, planOnly: true },
      { env: { ROPES_STATE_HOME: state } }
    );
    expect(planSlice.ok).toBe(true);
    if (planSlice.ok && planSlice.value.kind === "report") {
      expect(planSlice.value.report.plan?.batches.length).toBe(1);
      expect(planSlice.value.report.steps).toEqual([]);
    }

    // Identical repeated checks keep distinct immutable records; nested configs share worktree history.
    const nested = path.join(repo, "packages", "sub");
    await mkdir(nested, { recursive: true });
    const nestedSaved = await saveRunReport(makeResult(nested, "nested"), {
      env: { ROPES_STATE_HOME: state },
    });
    const dupSaved = await saveRunReport(
      makeResult(repo, "no console allowed"),
      {
        env: { ROPES_STATE_HOME: state },
      }
    );
    expect(nestedSaved.ok).toBe(true);
    expect(dupSaved.ok).toBe(true);
    if (saved.ok && dupSaved.ok) {
      expect(dupSaved.runId).toBe(saved.runId);
      expect(dupSaved.path).not.toBe(saved.path);
    }
    const listed = await listRunReports(repo, {
      env: { ROPES_STATE_HOME: state },
    });
    expect(listed.ok && listed.runs.length).toBe(3);

    // Nested member worktrees inside a parent repo stay isolated from each other.
    const memberA = path.join(repo, ".repos", "alpha");
    const memberB = path.join(repo, ".repos", "beta");
    await Promise.all([
      mkdir(path.join(memberA, ".git"), { recursive: true }),
      mkdir(path.join(memberB, ".git"), { recursive: true }),
    ]);
    await saveRunReport(makeResult(memberA, "member-a"), {
      env: { ROPES_STATE_HOME: state },
    });
    await saveRunReport(makeResult(memberB, "member-b"), {
      env: { ROPES_STATE_HOME: state },
    });
    const listMemberA = await listRunReports(memberA, {
      env: { ROPES_STATE_HOME: state },
    });
    const listMemberB = await listRunReports(memberB, {
      env: { ROPES_STATE_HOME: state },
    });
    expect(listMemberA.ok && listMemberA.runs.length).toBe(1);
    expect(listMemberB.ok && listMemberB.runs.length).toBe(1);
  });
});
