import type { Adapter, AdapterDescriptor, StepInput } from "../adapter.ts";
import { allIncomplete } from "../batch.ts";
import { probeOnPath } from "../on-path.ts";
import { heldTo } from "../pins.ts";
import { missingCodegenReason } from "./codegen.ts";
import { withoutKeptImports } from "./kept-imports.ts";
import type { KeptImport } from "./kept-imports.ts";
import { compilerCoverage } from "./migrate/typescript-compiler/coverage.ts";
import {
  replacedTscRules,
  replacesTsc,
} from "./migrate/typescript-compiler/index.ts";
import type { Program } from "./program.ts";
import { listProgram, previewProgram } from "./program.ts";
import { checkProject } from "./run-project.ts";
import { checkBatch } from "./run.ts";

const ID = "bun-check";
const TOOL = "bun";

/**
 * What applies when the repository does not pin Bun. The output mapping was
 * checked against 1.4.4.
 */
export const SUPPORTED_RANGE = ">=1.4.4 <2.0.0";

export interface BunCheckOptions {
  /** The exact version the repository pins, when it pins one. */
  readonly version?: string | undefined;
  /** The executable to look up on `PATH`. */
  readonly command?: string;
  /** Root-relative compiler config filename (for codegen and compare checks). */
  readonly configFile?: string;
  /** The verified options-only config extended by the root project, if any. */
  readonly inheritedPreset?: (root: string) => Promise<string | undefined>;
  /** Root configs that must import a file Ropes keeps by its full name. */
  readonly keptImports?: readonly KeptImport[];
  /** Project config filenames that invalidate whole-workspace type checking. */
  readonly programInputs?: readonly string[];
}

/**
 * The type check, through `bun check`. It runs once for the files of a
 * batch and never writes, so `fix` only checks. Ropes does not install Bun:
 * the binary must be on `PATH` at the pinned version, or its steps are
 * incomplete. It is off until the Ropes config asks for it.
 */
export const bunCheckAdapter = (options: BunCheckOptions = {}): Adapter => {
  const command = options.command ?? TOOL;
  const descriptor: AdapterDescriptor = {
    ...heldTo(options.version, SUPPORTED_RANGE),
    diffScope: "program",
    enabledBy: "typescript.enabled",
    extensions: [".ts", ".tsx", ".mts", ".cts"],
    id: ID,
    optIn: true,
    platforms: ["darwin", "linux", "win32"],
    ...(options.programInputs === undefined
      ? {}
      : { programInputs: options.programInputs }),
    tool: TOOL,
    unit: "file",
    writes: false,
  };
  const run = async (input: StepInput, project?: Program) => {
    if (project === undefined && options.configFile !== undefined) {
      const missingCodegen = await missingCodegenReason(
        input.root,
        options.configFile
      );
      if (missingCodegen !== null) {
        return allIncomplete(input, missingCodegen);
      }
    }
    const binary = Bun.which(command);
    return binary === null
      ? allIncomplete(input, `${command} is not on PATH`)
      : await withoutKeptImports(
          input.root,
          project === undefined
            ? await checkBatch(binary, input)
            : await checkProject(binary, project, input),
          options.keptImports ?? []
        );
  };
  const adapter: Adapter = {
    check: run,
    descriptor,
    fix: run,
    probe: () => probeOnPath(command),
    project: ({ typescript }) =>
      typescript === undefined
        ? undefined
        : {
            prerequisites: [
              ...typescript.projects,
              ...typescript.requiredInputs,
            ],
            preview: (root, present) =>
              previewProgram(command, options.configFile, root, present),
            resolve: async (root, present, checkout) => {
              const file = options.configFile;
              if (
                file === undefined ||
                typescript.projects.length !== 1 ||
                typescript.projects[0] !== file
              ) {
                return {
                  message: `TypeScript project checking requires a single root project${file === undefined ? "" : ` (${file})`}.`,
                  ok: false,
                };
              }
              const project = {
                checkout,
                file,
                inheritedPreset: options.inheritedPreset,
                requiredInputs: typescript.requiredInputs,
              };
              const listed = await listProgram(command, project, root, present);
              if (!listed.ok) {
                return { message: listed.reason, ok: false };
              }
              const check = (input: StepInput) => run(input, project);
              return {
                adapter: {
                  ...adapter,
                  check,
                  descriptor: {
                    ...descriptor,
                    project: { file, inputs: new Set(listed.files) },
                    unit: "workspace",
                  },
                  fix: check,
                  projectCoverage: compilerCoverage(
                    command,
                    file,
                    options.inheritedPreset,
                    true
                  ),
                },
                ok: true,
              };
            },
          },
    ...(options.configFile === undefined
      ? {}
      : {
          projectCoverage: compilerCoverage(
            command,
            options.configFile,
            options.inheritedPreset
          ),
          replacedRules: replacedTscRules(options.configFile),
          replaces: replacesTsc(options.configFile),
        }),
  };
  return adapter;
};
