import { realpath } from "node:fs/promises";
import path from "node:path";

import type { Covered } from "../../../adapter.ts";
import { exec } from "../../../exec.ts";
import type { Exit } from "../../../exec.ts";
import { missingCodegenReason } from "../../codegen.ts";
import {
  configRefusal,
  findTscBinary,
  readCompilerConfig,
  readOnlyProject,
  otherProject,
} from "./project.ts";

const BUNDLED = /^bundled:\/\/\/libs\/lib(?:\.[a-z0-9]+)*\.d\.ts$/u;
const LIBRARY =
  /\/node_modules\/(?:typescript|@typescript\/typescript-[\w-]+)\/lib\/lib(?:\.[a-z0-9]+)*\.d\.ts$/u;
const CLEAN = /^(?:✓ )?No type errors in \d+ files?(?: \[[^\r\n]+\])?$/u;

const incomplete = (reason: string): Covered => ({ ok: false, reason });

const installedDependency = (file: string, present: ReadonlySet<string>) =>
  !present.has(file) && file.split("/").includes("node_modules");

const invalidInput = (file: string): boolean => {
  const portable = file.replaceAll(path.sep, "/");
  return (
    !path.isAbsolute(file) ||
    portable.includes("\\") ||
    portable.split("/").some((part) => part === ".." || part === ".")
  );
};

const outside = (file: string): boolean =>
  path.isAbsolute(file) || file === ".." || file.startsWith("../");

// Only dependency and compiler support files can be discarded. An imported
// declaration in a generated directory is still part of the local program.
const inputs = async (
  root: string,
  run: Exit,
  source: "bun" | "tsc",
  present: ReadonlySet<string>
): Promise<Covered> => {
  const stderr = run.stderr.trim();
  if (
    run.exitCode !== 0 ||
    (stderr !== "" && (source !== "bun" || !CLEAN.test(stderr)))
  ) {
    return incomplete(`${source} could not list its project inputs cleanly`);
  }
  const files = new Set<string>();
  for (const line of run.stdout.split(/\r?\n/u)) {
    if (line === "" || (source === "bun" && BUNDLED.test(line))) {
      continue;
    }
    if (invalidInput(line)) {
      return incomplete(`${source} printed an unusable project input`);
    }
    const target = await realpath(line).catch(() => null);
    if (target === null) {
      return incomplete(`${source} listed a missing project input`);
    }
    const relative = path.relative(root, target).replaceAll(path.sep, "/");
    if (outside(relative)) {
      if (source === "tsc" && LIBRARY.test(target.replaceAll(path.sep, "/"))) {
        continue;
      }
      return incomplete(
        `${source} listed a project input outside the workspace`
      );
    }
    if (installedDependency(relative, present)) {
      continue;
    }
    if (
      path.relative(target, line) !== "" ||
      !/\.(?:[mc]?ts|tsx|json)$/u.test(relative) ||
      !(await Bun.file(target).exists())
    ) {
      return incomplete(
        `${source} listed a noncanonical or unsupported project input`
      );
    }
    if (!relative.endsWith(".json")) {
      files.add(relative);
    }
  }
  return files.size === 0
    ? incomplete(`${source} listed no local TypeScript inputs`)
    : { files: [...files].toSorted(), ok: true };
};

/** Compare native project lists, separately from file-mode check selection. */
export const compilerCoverage =
  (
    command: string,
    configFile: string,
    inheritedPreset?: (root: string) => Promise<string | undefined>
  ) =>
  async (root: string, present: readonly string[]): Promise<Covered> => {
    const config = path.join(root, configFile);
    const canonical = await realpath(root);
    const parsed = await readCompilerConfig(config);
    if (
      path.basename(configFile) !== configFile ||
      path.extname(configFile) !== ".json" ||
      parsed === null ||
      (await realpath(config).catch(() => null)) !==
        path.join(canonical, configFile)
    ) {
      return incomplete(
        `Project coverage requires a readable, local root ${configFile}`
      );
    }
    const refusal = configRefusal(configFile, parsed);
    if (refusal !== null) {
      return refusal;
    }
    if (
      parsed.references !== undefined &&
      (!Array.isArray(parsed.references) || parsed.references.length > 0)
    ) {
      return incomplete("Compare each referenced TypeScript project directly");
    }
    const missing = await missingCodegenReason(root, configFile);
    if (missing !== null) {
      return incomplete(missing);
    }
    const tsc = await findTscBinary(root);
    const bun = Bun.which(command);
    if (tsc === null || bun === null) {
      return incomplete("Both tsc and Bun are required for project coverage");
    }
    try {
      const [original, replacement] = await Promise.all([
        exec(
          [...readOnlyProject(tsc, configFile), "--listFilesOnly"],
          canonical
        ),
        exec(
          [
            bun,
            "check",
            "--no-script",
            "--no-pretty",
            "--listFilesOnly",
            "-p",
            configFile,
          ],
          canonical
        ),
      ]);
      const visible = new Set(present);
      const before = await inputs(canonical, original, "tsc", visible);
      if (!before.ok) {
        return before;
      }
      const after = await inputs(canonical, replacement, "bun", visible);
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
      const other = await otherProject(
        canonical,
        configFile,
        present,
        before.files,
        await inheritedPreset?.(canonical)
      );
      return other === undefined
        ? before
        : incomplete(
            `Compare additional TypeScript config ${other} separately`
          );
    } catch {
      return incomplete("The TypeScript project inputs could not be read");
    }
  };
