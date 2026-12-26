import { expect } from "bun:test";

import { adaptersFor } from "../src/adapters/registry.ts";
import { runCheck } from "../src/commands/check.ts";
import { runCompare } from "../src/commands/compare.ts";
import { runExplain } from "../src/commands/explain.ts";
import { runFix } from "../src/commands/fix.ts";
import { runPolicyImpact } from "../src/commands/policy-impact.ts";
import type { Plan } from "../src/contracts/plan.ts";
import type { Result } from "../src/contracts/result.ts";
import { renderHuman } from "../src/render/human.ts";
import { renderPlan } from "../src/render/plan.ts";
import { fixtureGit } from "./acceptance-repo.ts";
import {
  CORE,
  SHARED,
  STORE,
  configFor,
  deps,
  projectsTest,
  write,
  wrongType,
} from "./bun-check-projects-fixture.ts";

const NOTICE = "Types were not checked.";
const UNFORMATTED = "export   const   core=1\n";
const SOURCE = "packages/core/src/core.ts";

/** The formatter gives the sources a check that is not a project's. */
const partialTest = (title: string, body: (root: string) => Promise<void>) => {
  projectsTest(title, async (root) => {
    await write(
      root,
      "ropes.toml",
      configFor([CORE, STORE], "[format]\nenabled = true\n")
    );
    await body(root);
  });
};

const settled = <T>(
  ran:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string }
): T => {
  if (!ran.ok) {
    throw new Error(ran.error);
  }
  return ran.value;
};

/** The steps of one file, without the ones that belong to a project. */
const otherSteps = (plan: Plan, file: string) =>
  plan.paths
    .find((entry) => entry.path === file)
    ?.steps.filter((step) => step.project === undefined);

const expectPartial = (result: Result) => {
  expect(result.steps.some((step) => step.project !== undefined)).toBe(false);
  expect(result.steps.some((step) => step.adapter === "bun-check")).toBe(false);
  expect(result.notices?.join("\n")).toContain(NOTICE);
  const { selection } = result.plan;
  expect(
    selection.kind === "workspace" ? undefined : selection.omittedProjects
  ).toEqual([CORE, STORE]);
  expect(renderHuman(result)).toContain(`Note: ${NOTICE}`);
};

partialTest(
  "a check of named paths runs the other tools and says types were left out",
  async (root) => {
    await write(root, SHARED, wrongType);
    const full = settled(
      await runExplain({ cwd: root, paths: [] }, deps, false)
    );
    const explained = settled(
      await runExplain({ cwd: root, paths: [SHARED] }, deps, false)
    );
    // The file keeps every step it has in a full run, except the projects'.
    expect(otherSteps(explained.plan, SHARED)?.length).toBeGreaterThan(0);
    expect(otherSteps(explained.plan, SHARED)).toEqual(
      otherSteps(full.plan, SHARED)
    );
    expect(renderPlan(explained.plan, explained)).toContain(NOTICE);
    expect(renderPlan(full.plan, full)).not.toContain(NOTICE);

    const file = settled(await runCheck({ cwd: root, paths: [SHARED] }, deps));
    expect(file.outcome).toBe("clean");
    expectPartial(file);
    const folder = settled(
      await runCheck({ cwd: root, paths: ["shared"] }, deps)
    );
    expectPartial(folder);

    const workspace = settled(await runCheck({ cwd: root, paths: [] }, deps));
    expect(workspace.outcome).toBe("findings");
    expect(workspace.notices?.join("\n") ?? "").not.toContain(NOTICE);
  }
);

partialTest(
  "a check of changes leaves the projects out without widening to the workspace",
  async (root) => {
    await fixtureGit(root, "add", "--all");
    await fixtureGit(root, "commit", "--quiet", "--message", "Start");
    await write(root, SOURCE, UNFORMATTED);
    const ran = settled(
      await runCheck({ changes: "uncommitted", cwd: root, paths: [] }, deps)
    );
    expect(ran.outcome).toBe("findings");
    expect(ran.plan.paths.map((entry) => entry.path)).toEqual([SOURCE]);
    expectPartial(ran);
  }
);

partialTest(
  "a fix of named paths writes them and says types were left out",
  async (root) => {
    await write(root, SOURCE, UNFORMATTED);
    const fixed = settled(await runFix({ cwd: root, paths: [SOURCE] }, deps));
    expect(fixed.changed).toEqual([SOURCE]);
    expect(fixed.result.outcome).toBe("clean");
    expectPartial(fixed.result);
  }
);

partialTest(
  "commands that answer for the whole project still refuse a partial selection",
  async (root) => {
    const request = { cwd: root, paths: [SHARED] };
    // The refusal comes before any tool is asked what it ignores.
    const asked: string[] = [];
    const watched = {
      adapters: (...given: Parameters<typeof adaptersFor>) =>
        adaptersFor(...given).map((adapter) => ({
          ...adapter,
          covers: () => {
            asked.push(adapter.descriptor.id);
            return Promise.resolve({ files: [], ok: true as const });
          },
        })),
    };
    const compared = await runCompare(request, watched);
    const impact = await runPolicyImpact(
      {
        ...request,
        after: "2026-02-01T00:00:00Z",
        before: "2026-01-01T00:00:00Z",
      },
      watched
    );
    expect(asked).toEqual([]);
    for (const ran of [compared, impact]) {
      expect(ran.ok ? "unexpected success" : ran.error).toContain(
        "require a workspace selection"
      );
    }
  }
);
