import { realpath } from "node:fs/promises";
import path from "node:path";

import type { Covered } from "../adapter.ts";
import { exec } from "../exec.ts";
import { missingCodegenReason } from "./codegen.ts";
import {
  configRefusal,
  otherProject,
  readCompilerConfig,
} from "./migrate/typescript-compiler/project.ts";
import { listedInputs, localInputs } from "./program-inputs.ts";

export interface Program {
  readonly checkout?: string;
  readonly file: string;
  readonly inheritedPreset?:
    | ((root: string) => Promise<string | undefined>)
    | undefined;
  readonly requiredInputs: readonly string[];
  /** Every project the config names. None counts as an unchecked other. */
  readonly named?: readonly string[];
}

/** A config inside the checkout, named the one way Git and the plan name it. */
const localConfig = (configFile: string): boolean =>
  !configFile.includes("\\") &&
  !path.posix.isAbsolute(configFile) &&
  path.posix.normalize(configFile) === configFile &&
  !configFile.split("/").includes("..") &&
  path.posix.extname(configFile) === ".json";

/** Only a canonical, readable, local project can establish whole-project coverage. */
export const projectProblem = async (
  root: string,
  configFile: string
): Promise<string | null> => {
  const config = path.join(root, configFile);
  const parsed = await readCompilerConfig(config);
  if (
    !localConfig(configFile) ||
    parsed === null ||
    (await realpath(config).catch(() => null)) !== config
  ) {
    return `Project coverage requires a readable, local ${configFile}`;
  }
  const refusal = configRefusal(configFile, parsed);
  if (refusal !== null) {
    return refusal.reason;
  }
  if (
    parsed.references !== undefined &&
    (!Array.isArray(parsed.references) || parsed.references.length > 0)
  ) {
    return "Compare each referenced TypeScript project directly";
  }
  return await missingCodegenReason(root, configFile);
};

export const validateInputs = async (
  root: string,
  project: Program,
  present: readonly string[],
  listed: Covered
): Promise<Covered> => {
  if (!listed.ok) {
    return listed;
  }
  const inputs = new Set(listed.files);
  const missing = project.requiredInputs.find((file) => !inputs.has(file));
  if (missing !== undefined) {
    return {
      ok: false,
      reason: `Required input ${missing} is missing from project ${project.file}. Generate it or check the compiler configuration.`,
    };
  }
  const other = await otherProject(
    root,
    project.file,
    present,
    listed.files,
    await project.inheritedPreset?.(root),
    project.named ?? []
  );
  return other === undefined
    ? listed
    : {
        ok: false,
        reason: `Additional TypeScript config ${other} is not checked. Name it in typescript.projects or compare it separately`,
      };
};

export const listCommand = (bun: string, config: string) => [
  bun,
  "check",
  "--no-script",
  "--no-pretty",
  "--listFilesOnly",
  "-p",
  config,
];

/**
 * A missing managed preset can produce a diagnostic alongside the file list.
 * Use absolute paths only as copy hints. The repaired config must still pass
 * normal discovery and checking, including the required input checks.
 */
export const previewProgram = async (
  command: string,
  file: string | undefined,
  root: string,
  present: readonly string[]
): Promise<Covered> => {
  const binary = Bun.which(command);
  if (
    binary === null ||
    file === undefined ||
    (await projectProblem(root, file)) !== null
  ) {
    return { files: [], ok: true };
  }
  const run = await exec(listCommand(binary, file), root);
  const paths = run.stdout
    .split(/\r?\n/u)
    .filter((line) => path.isAbsolute(line));
  return paths.length === 0
    ? { files: [], ok: true }
    : await localInputs(root, paths, "bun", new Set(present), true);
};

/** A regular project check needs only Bun. Native comparison asks both compilers. */
export const listProgram = async (
  command: string,
  project: Program,
  root: string,
  present: readonly string[]
): Promise<Covered> => {
  try {
    const canonical = await realpath(root);
    const problem = await projectProblem(canonical, project.file);
    if (problem !== null) {
      return { ok: false, reason: problem };
    }
    const binary = Bun.which(command);
    if (binary === null) {
      return { ok: false, reason: `${command} is not on PATH` };
    }
    const ran = await exec(listCommand(binary, project.file), canonical);
    const listed = await listedInputs(
      canonical,
      ran,
      "bun",
      new Set(present),
      true,
      project.checkout
    );
    return await validateInputs(canonical, project, present, listed);
  } catch {
    return {
      ok: false,
      reason: `Could not read the inputs of TypeScript project ${project.file}`,
    };
  }
};
