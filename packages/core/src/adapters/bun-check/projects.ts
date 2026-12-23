import { stat } from "node:fs/promises";
import path from "node:path";

import type { Adapter, Covered, FileOutcome, StepInput } from "../adapter.ts";
import type { SettledProjects } from "../found.ts";
import { compilerCoverage } from "./migrate/typescript-compiler/coverage.ts";
import {
  replacedTscRules,
  replacesTsc,
} from "./migrate/typescript-compiler/index.ts";
import type { Program } from "./program.ts";
import { listProgram, previewProgram } from "./program.ts";

export interface NamedProjects {
  readonly command: string;
  readonly inheritedPreset: Program["inheritedPreset"];
  readonly named: readonly string[];
  readonly requiredInputs: readonly string[];
  /** Configs left unchecked on purpose, which the unnamed-config guard skips. */
  readonly unchecked: readonly string[];
}

const isFile = async (file: string): Promise<boolean> => {
  try {
    const found = await stat(file);
    return found.isFile();
  } catch {
    return false;
  }
};

/** Copy hints for every named project, so setup repair can validate each one. */
export const previewProjects = async (
  { command, named }: NamedProjects,
  root: string,
  present: readonly string[]
): Promise<Covered> => {
  const files = new Set<string>();
  for (const file of named) {
    const listed = await previewProgram(command, file, root, present);
    if (!listed.ok) {
      return listed;
    }
    for (const input of listed.files) {
      files.add(input);
    }
  }
  return { files: [...files], ok: true };
};

const missingFrom = (named: readonly string[]) =>
  named.length === 1
    ? `project ${named[0] ?? ""}`
    : `every project (${named.join(", ")})`;

/**
 * One engine for each named project. Each lists its own inputs, and the
 * check of one never answers for another. A required input must belong to
 * at least one project. Each project that lists it keeps it required, so a
 * later run that loses it is incomplete.
 */
export const bindProjects = async (
  base: Adapter,
  settings: NamedProjects,
  run: (input: StepInput, project: Program) => Promise<readonly FileOutcome[]>,
  where: {
    readonly root: string;
    readonly present: readonly string[];
    readonly checkout: string;
  }
): Promise<SettledProjects> => {
  const { command, inheritedPreset, named, requiredInputs, unchecked } =
    settings;
  if (new Set(named).size !== named.length) {
    return { message: "typescript.projects names a project twice.", ok: false };
  }
  // Read the disk, not the Git file list: an editor config is often ignored.
  const onDisk = await Promise.all(
    unchecked.map((file) => isFile(path.join(where.root, file)))
  );
  const stale = unchecked.find((_, index) => onDisk[index] !== true);
  if (stale !== undefined) {
    return {
      message: `typescript.unchecked names ${stale}, which is not in the repository. Remove it from the list.`,
      ok: false,
    };
  }
  // Every config the guard may pass over: the checked ones and those left out on purpose.
  const accounted = [...named, ...unchecked];
  const listed = new Map<string, ReadonlySet<string>>();
  for (const file of named) {
    const found = await listProgram(
      command,
      {
        checkout: where.checkout,
        file,
        inheritedPreset,
        named: accounted,
        requiredInputs: [],
      },
      where.root,
      where.present
    );
    if (!found.ok) {
      return { message: found.reason, ok: false };
    }
    listed.set(file, new Set(found.files));
  }
  const missing = requiredInputs.find((input) =>
    named.every((file) => listed.get(file)?.has(input) !== true)
  );
  if (missing !== undefined) {
    return {
      message: `Required input ${missing} is missing from ${missingFrom(named)}. Generate it or check the compiler configuration.`,
      ok: false,
    };
  }
  return {
    adapters: named.map((file): Adapter => {
      const inputs = listed.get(file) ?? new Set<string>();
      const project: Program = {
        checkout: where.checkout,
        file,
        inheritedPreset,
        named: accounted,
        requiredInputs: requiredInputs.filter((input) => inputs.has(input)),
      };
      const check = (input: StepInput) => run(input, project);
      return {
        ...base,
        check,
        descriptor: {
          ...base.descriptor,
          project: { file, inputs },
          unit: "workspace",
        },
        fix: check,
        projectCoverage: compilerCoverage(
          command,
          file,
          inheritedPreset,
          true,
          accounted
        ),
        // The native compiler compares against the same config, never the root.
        ...(base.replaces === undefined ? {} : { replaces: replacesTsc(file) }),
        ...(base.replacedRules === undefined
          ? {}
          : { replacedRules: replacedTscRules(file) }),
      };
    }),
    ok: true,
  };
};
