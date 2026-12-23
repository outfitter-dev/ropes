import { realpath } from "node:fs/promises";

import type { Covered } from "../../../adapter.ts";
import { exec } from "../../../exec.ts";
import { listedInputs } from "../../program-inputs.ts";
import { listCommand, projectProblem, validateInputs } from "../../program.ts";
import { findTscBinary, readOnlyProject } from "./project.ts";

const incomplete = (reason: string): Covered => ({ ok: false, reason });

/** Compare native project lists, separately from file-mode check selection. */
export const compilerCoverage =
  (
    command: string,
    configFile: string,
    inheritedPreset?: (root: string) => Promise<string | undefined>,
    includeData = false,
    // The other named projects, which are checked on their own steps.
    named: readonly string[] = []
  ) =>
  async (root: string, present: readonly string[]): Promise<Covered> => {
    try {
      const canonical = await realpath(root);
      const problem = await projectProblem(canonical, configFile);
      if (problem !== null) {
        return incomplete(problem);
      }
      const tsc = await findTscBinary(root);
      const bun = Bun.which(command);
      if (tsc === null || bun === null) {
        return incomplete("Both tsc and Bun are required for project coverage");
      }
      const [original, replacement] = await Promise.all([
        exec(
          [...readOnlyProject(tsc, configFile), "--listFilesOnly"],
          canonical
        ),
        exec(listCommand(bun, configFile), canonical),
      ]);
      const visible = new Set(present);
      const before = await listedInputs(
        canonical,
        original,
        "tsc",
        visible,
        includeData
      );
      if (!before.ok) {
        return before;
      }
      const after = await listedInputs(
        canonical,
        replacement,
        "bun",
        visible,
        includeData
      );
      if (!after.ok) {
        return after;
      }
      if (
        before.files.length !== after.files.length ||
        before.files.some((file, i) => file !== after.files[i])
      ) {
        return incomplete(
          "Bun and tsc listed different local TypeScript inputs"
        );
      }
      return await validateInputs(
        canonical,
        { file: configFile, inheritedPreset, named, requiredInputs: [] },
        present,
        before
      );
    } catch {
      return incomplete("The TypeScript project inputs could not be read");
    }
  };
