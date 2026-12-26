import { expect } from "bun:test";
import path from "node:path";

import { runCheck } from "../src/commands/check.ts";
import { runDoctor } from "../src/commands/doctor.ts";
import { recordBaseline } from "../src/commands/rules-baseline.ts";
import { BASELINE_FILE } from "../src/contracts/baseline.ts";
import {
  CORE,
  SHARED,
  STORE,
  compiler,
  deps,
  missingOverride,
  projectsTest,
  write,
} from "./bun-check-projects-fixture.ts";

const RULE = "bun-check/TS4114";

const checked = async (root: string) => {
  const ran = await runCheck({ cwd: root, paths: [] }, deps);
  if (!ran.ok) {
    throw new Error(ran.error);
  }
  return ran.value;
};

const record = (root: string): Promise<unknown> =>
  Bun.file(path.join(root, BASELINE_FILE)).json();

/** Core stops reporting the missing override, and Store starts to. */
const swap = async (root: string): Promise<void> => {
  await write(root, CORE, compiler(false, ["../../shared/*.ts", "src/*.ts"]));
  await write(root, STORE, compiler(true, ["../../shared/*.ts"]));
};

projectsTest(
  "a finding one project fixed does not cover a new one in another",
  async (root) => {
    await write(root, SHARED, missingOverride);
    const wrote = await recordBaseline(
      { cwd: root, paths: [], yes: true },
      deps
    );
    expect(wrote.ok).toBe(true);
    expect(await record(root)).toEqual({
      entries: { [SHARED]: { [`${RULE} (${CORE})`]: 1 } },
      version: 1,
    });
    const held = await checked(root);
    expect(held.outcome).toBe("clean");
    await swap(root);
    const swapped = await checked(root);
    expect(swapped.outcome).toBe("findings");
    expect(swapped.baseline).toMatchObject({ fixed: 1, held: 0 });
  }
);

projectsTest(
  "a record from before still holds, and doctor --fix names its projects",
  async (root) => {
    await write(root, SHARED, missingOverride);
    await write(
      root,
      BASELINE_FILE,
      `${JSON.stringify({ entries: { [SHARED]: { [RULE]: 1 } }, version: 0 })}\n`
    );
    const held = await checked(root);
    expect(held.outcome).toBe("clean");
    expect(held.baseline).toEqual({ fixed: 0, held: 1, over: [] });
    const fixed = await runDoctor({ cwd: root, fix: true, paths: [] }, deps);
    if (!fixed.ok) {
      throw new Error(fixed.error);
    }
    expect(fixed.value.baseline).toMatchObject({ lowered: 0, written: true });
    expect(fixed.value.baseline?.notes.join(" ")).toContain("1 recorded");
    expect(await record(root)).toEqual({
      entries: { [SHARED]: { [`${RULE} (${CORE})`]: 1 } },
      version: 1,
    });
    await swap(root);
    const swapped = await checked(root);
    expect(swapped.outcome).toBe("findings");
  }
);
