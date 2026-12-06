import { writeFile } from "node:fs/promises";
import path from "node:path";

import { loadConfig, ROPES_FILE } from "../config/load.ts";
import { parseConfigTable } from "../config/parse.ts";
import type { FixReport } from "../contracts/fix.ts";
import { unifiedDiff } from "../render/diff.ts";
import type { Operation } from "./command.ts";
import { writePlan } from "./fix.ts";
import type { CommandDeps, Prepared } from "./prepare.ts";
import { prepareSetup } from "./setup.ts";
import {
  inheritedBy,
  sparing,
  starterConfig,
  STARTER_CONFIG,
} from "./starter.ts";

export interface InitRequest {
  readonly cwd: string;
  readonly dryRun?: boolean;
  readonly strict?: boolean;
  readonly yes?: boolean;
}

const priorConfig =
  "This repository uses retired policy configuration. Run `rope migrate` for manual migration steps.";
const configChanged =
  "The repository config changed during setup. Run rope init again.";

const prepareStarter = async (
  request: InitRequest,
  deps: CommandDeps,
  text: string
): Promise<
  Operation<{ readonly fresh: boolean; readonly setup: Prepared }>
> => {
  const starter = parseConfigTable(Bun.TOML.parse(text), {
    file: ROPES_FILE,
    prefix: "",
  });
  if (!starter.ok) {
    return { error: "The bundled Ropes starter config is invalid.", ok: false };
  }
  const prepared = await prepareSetup(request.cwd, deps, {
    starter: starter.value,
    strict: request.strict === true,
  });
  return prepared.ok
    ? {
        ok: true,
        value: {
          fresh: prepared.value.config === starter.value,
          setup: prepared.value,
        },
      }
    : prepared;
};

const starterFor = async ({
  adapters,
  plan,
  root,
}: Prepared): Promise<string> => {
  const found = await inheritedBy(adapters, root.root);
  const kept = [
    ...plan.paths.map((file) => file.path),
    ...found.flatMap((input) => input.keeps ?? []),
  ];
  return starterConfig(sparing(found, kept));
};

/** Puts the new config first in a report about the files Ropes keeps. */
const withStarter = (report: FixReport, starter: string): FixReport => ({
  ...report,
  changed: [ROPES_FILE, ...report.changed],
  diff: unifiedDiff(ROPES_FILE, "", starter) + report.diff,
});

const writeFresh = async (
  setup: Prepared,
  starter: string,
  dryRun: boolean
): Promise<Operation<FixReport>> => {
  const { root } = setup;
  // Installing a policy changes what every other command reads. Settle the
  // proposed setup in scratch first, including untracked migration inputs.
  const preview = await writePlan(setup, { dryRun: true, mode: "doctor" });
  if (!preview.ok) {
    return preview;
  }
  if (preview.value.result.outcome !== "clean") {
    // Nothing is written, and the config that was proposed is still shown.
    return { ok: true, value: withStarter(preview.value, starter) };
  }
  if (!dryRun) {
    const current = await loadConfig(root.root);
    if (!current.ok || current.value.file !== null) {
      return { error: configChanged, ok: false };
    }
    // An overlapping init must never replace another writer's config.
    await writeFile(path.join(root.root, ROPES_FILE), starter, { flag: "wx" });
  }
  const ran = dryRun
    ? preview
    : await writePlan(setup, { dryRun, mode: "doctor" });
  if (!ran.ok) {
    return ran;
  }
  return { ok: true, value: withStarter(ran.value, starter) };
};

export const runRopesInit = async (
  request: InitRequest,
  deps: CommandDeps
): Promise<Operation<FixReport>> => {
  const initial = STARTER_CONFIG;
  const prepared = await prepareStarter(request, deps, initial);
  if (!prepared.ok) {
    return prepared;
  }
  const { fresh, setup } = prepared.value;
  if (setup.config.file !== ROPES_FILE) {
    return { error: priorConfig, ok: false };
  }
  const dryRun = request.yes !== true || request.dryRun === true;
  if (!fresh) {
    return await writePlan(setup, { dryRun, mode: "doctor" });
  }
  const starter = await starterFor(setup);
  if (starter === initial) {
    return await writeFresh(setup, starter, dryRun);
  }
  const revised = await prepareStarter(request, deps, starter);
  if (!revised.ok) {
    return revised;
  }
  return revised.value.fresh
    ? await writeFresh(revised.value.setup, starter, dryRun)
    : { error: configChanged, ok: false };
};
