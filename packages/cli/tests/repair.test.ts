import { expect, test } from "bun:test";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { diagnoseRepairs, parseResult, readRepairs } from "@ropes/core";
import { renderJson } from "@ropes/core/render";

import {
  fixtureGit,
  json,
  runEntry,
  withFixture,
} from "../../core/tests/acceptance-repo.ts";
import { testGitEnv as fixtureEnv } from "../../core/tests/git-env.ts";
import manifest from "../package.json" with { type: "json" };
import { linkRepairTools } from "./repair-path.ts";
import { FILES, RATIONALE } from "./trace-fixture.ts";

const HOOK = fileURLToPath(new URL("repair-hook.ts", import.meta.url));
const READER = fileURLToPath(new URL("repair-reader.ts", import.meta.url));
const ROPE = new URL(manifest.bin.rope, new URL("../", import.meta.url));

// A hook's `GIT_DIR` or a developer's Git config must not reach the fixture.
const checkFixture = async (cwd: string) => {
  const ran = await runEntry(ROPE, ["check", "--json"], cwd);
  const result = parseResult(json(ran));
  if (!result.ok) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.value;
};

test("a fresh offline reader recovers the failed attempt and verified repair", async () => {
  const astGrep = Bun.which("ast-grep");
  if (astGrep === null) {
    console.warn(
      "skipped: ast-grep is not on PATH, so the offline repair proof did not run"
    );
    return;
  }
  const git = Bun.which("git");
  if (git === null) {
    throw new Error("The offline repair proof requires git.");
  }
  const history = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-repairs-"))
  );
  const records = path.join(history, "records");
  const baseline = path.join(history, "original.json");
  const engines = path.join(history, "engines");
  const sentinelName = "REPAIR_TEST_CREDENTIAL_SENTINEL";
  const sentinel = "repair-test-credential-must-not-be-recorded";
  try {
    await linkRepairTools(engines, astGrep, git);
    await withFixture(async ({ main }) => {
      await Promise.all(
        Object.entries(FILES).map(([file, text]) =>
          Bun.write(path.join(main.root, file), text)
        )
      );
      const config = `${FILES["ropes.toml"] ?? ""}\n[overrides.typescript]\nenabled = false\n[typescript]\nenabled = true\npreset = false\n`;
      await Bun.write(path.join(main.root, "ropes.toml"), config);
      await Bun.write(
        path.join(main.root, "src/private/types.ts"),
        "export interface PrivateType { value: string }\n"
      );
      await Bun.write(path.join(main.root, "src/index.ts"), "export {};\n");
      await Bun.write(
        path.join(main.root, "tsconfig.json"),
        '{"compilerOptions":{"strict":true},"include":["src/**/*.ts"]}\n'
      );
      await fixtureGit(main.root, "add", "--all");
      await fixtureGit(
        main.root,
        "commit",
        "--quiet",
        "--message",
        "repair baseline"
      );
      const original = await checkFixture(main.root);
      expect(
        original.steps.flatMap((step) => step.findings.map(({ rule }) => rule))
      ).toContain("local/private-import");
      await Bun.write(baseline, renderJson(original));
      const hook = async (id: string, directory = records) => {
        const child = Bun.spawn([process.execPath, HOOK], {
          cwd: main.root,
          env: fixtureEnv({
            PATH: engines,
            REPAIR_TEST_CREDENTIAL_SENTINEL: sentinel,
            ROPES_REPAIR_BASELINE: baseline,
            ROPES_REPAIR_DIR: directory,
          }),
          stderr: "pipe",
          stdin: "pipe",
          stdout: "pipe",
        });
        await child.stdin.write(
          JSON.stringify({
            cwd: main.root,
            hook_event_name: "PostToolUse",
            session_id: "offline-pilot",
            tool_input: { file_path: path.join(main.root, "src/a file.ts") },
            tool_name: "Edit",
            tool_response: { success: true },
            tool_use_id: id,
          })
        );
        await child.stdin.end();
        const [stdout, stderr, exitCode] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        return { exitCode, stderr, stdout };
      };
      await Bun.write(
        path.join(main.root, "src/a file.ts"),
        'import { PrivateType } from "./index";\n'
      );
      const failed = await hook("first");
      expect(failed.exitCode).toBe(1);
      expect(failed.stderr).toBe("");
      const duplicate = await hook("first");
      expect(duplicate.exitCode).toBe(1);
      expect(await readdir(records)).toHaveLength(1);
      const storageFailure = await hook("cannot-save", baseline);
      expect(storageFailure.exitCode).toBe(failed.exitCode);
      expect(storageFailure.stdout).toBe(failed.stdout);
      expect(storageFailure.stderr).toContain("Repair evidence was not saved");
      await Bun.write(
        path.join(main.root, "src/index.ts"),
        'export type { PrivateType } from "./private/types";\n'
      );
      const fixed = await hook("second");
      expect(fixed.exitCode).toBe(0);
      expect(fixed.stderr).toBe("");
      const found = await readRepairs(records);
      if (!found.ok) {
        throw new Error(found.error);
      }
      expect(found.value).toHaveLength(2);
      const [first, second] = found.value;
      expect(
        first?.result.steps
          .flatMap((step) => step.findings.map(({ message }) => message))
          .join("\n")
      ).toContain("export");
      expect(first?.edit.patch).toContain(
        '+import { PrivateType } from "./index";'
      );
      expect(second?.result.outcome).toBe("clean");
      expect(second?.edit.patch).toContain(
        '+export type { PrivateType } from "./private/types";'
      );
      expect(second?.policy).toEqual(first?.policy);
      expect(
        second?.tools.map(({ tool, version }) => ({ tool, version }))
      ).toEqual(first?.tools.map(({ tool, version }) => ({ tool, version })));
      expect(second?.result.plan.selection).toEqual(
        first?.result.plan.selection
      );
      expect(second?.convention.authored.rationale).toBe(RATIONALE);
      const serialized = JSON.stringify(found.value);
      expect(serialized).not.toContain(engines);
      expect(serialized).not.toContain(sentinelName);
      expect(serialized).not.toContain(sentinel);
      expect(serialized).not.toContain(astGrep);
      expect(
        found.value.every(
          ({ childPathProbe }) => childPathProbe?.resolution === "symlink"
        )
      ).toBe(true);
      const diagnosed = diagnoseRepairs(found.value);
      expect(diagnosed).toHaveLength(2);
      expect(
        diagnosed[0]?.steps.some(
          ({ current, original: before }) =>
            current.observed &&
            before.observed &&
            current.adapter === before.adapter &&
            current.path === before.path &&
            current.status === "findings" &&
            before.status === "findings"
        )
      ).toBe(true);
      const repaired = diagnosed[1]?.steps.find(
        ({ change, current, original: before }) =>
          change === "matched" &&
          current.observed &&
          current.status === "passed" &&
          before.observed &&
          before.findings.some(({ rule }) => rule === "local/private-import")
      );
      expect(repaired).toBeDefined();
      expect(diagnosed[1]?.childPathProbe).toEqual({
        command: "ast-grep",
        observed: true,
        resolution: "symlink",
      });
      expect(diagnosed[1]?.parent).toEqual({ availability: "unknown" });
    });
    const saved = await readRepairs(records);
    if (!saved.ok) {
      throw new Error(saved.error);
    }
    await Promise.all(
      saved.value.map(async (record) => {
        const replay = path.join(history, `replay-${record.id}`);
        await Promise.all(
          Object.entries(record.edit.baseFiles).map(([file, text]) =>
            Bun.write(path.join(replay, file), text)
          )
        );
        await fixtureGit(replay, "init", "--quiet");
        const patch = path.join(history, `${record.id}.patch`);
        await Bun.write(patch, record.edit.patch);
        await fixtureGit(replay, "apply", patch);
        const rerun = await checkFixture(replay);
        expect(rerun.outcome).toBe(record.result.outcome);
        expect(rerun.steps.flatMap((step) => step.findings)).toEqual(
          record.result.steps.flatMap((step) => step.findings)
        );
      })
    );
    const child = Bun.spawn([process.execPath, READER, records], {
      cwd: history,
      env: fixtureEnv({ PATH: "" }),
      stderr: "pipe",
      stdout: "pipe",
    });
    const output = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(await new Response(child.stderr).text()).toBe("");
    expect(output).toContain('"evidence":"observed"');
    expect(output).toContain('"authored":');
    expect(output).toContain('"outcome":"findings"');
    expect(output).toContain('"outcome":"clean"');
    expect(output).toContain('"rule":"TS2305"');
    expect(output).toContain('"status":"findings"');
    expect(output).toContain('"availability":"unknown"');
    expect(output).not.toContain(sentinel);
    expect(output).not.toContain(astGrep);
  } finally {
    await rm(history, { force: true, recursive: true });
  }
}, 30_000);
