import { realpath } from "node:fs/promises";
import path from "node:path";

import type { Finding } from "../../contracts/finding.ts";
import type { FileOutcome, StepInput } from "../adapter.ts";
import { allIncomplete } from "../batch.ts";
import { exec } from "../exec.ts";
import { localInputs } from "./program-inputs.ts";
import { projectProblem, validateInputs } from "./program.ts";
import type { Program } from "./program.ts";
import { readOutput, unparsed } from "./run.ts";

const membershipChange = (
  planned: ReadonlySet<string>,
  actual: readonly string[]
): string | undefined => {
  const inputs = new Set(actual);
  const added = actual.find((file) => !planned.has(file));
  if (added !== undefined) {
    return `Project gained an unplanned input: ${added}`;
  }
  const removed = [...planned].find((file) => !inputs.has(file));
  return removed === undefined
    ? undefined
    : `Project no longer includes planned input: ${removed}`;
};

/** Use the input list from the run that produced the diagnostics. Never split a project into file batches. */
export const checkProject = async (
  binary: string,
  project: Program,
  input: StepInput
): Promise<FileOutcome[]> => {
  const root = await realpath(input.root);
  const problem = await projectProblem(root, project.file);
  if (problem !== null) {
    return allIncomplete(input, problem);
  }
  const ran = await exec(
    [
      binary,
      "check",
      "--no-script",
      "--no-pretty",
      "--all",
      // An inherited transpilation-only config must still check types.
      "--noCheck",
      "false",
      "-p",
      project.file,
      "--listFiles",
    ],
    root
  );
  const files: string[] = [];
  const diagnostics: string[] = [];
  for (const line of ran.stdout.split(/\r?\n/u)) {
    if (path.isAbsolute(line) || line.startsWith("bundled:///")) {
      files.push(line);
    } else {
      diagnostics.push(line);
    }
  }
  const planned = new Set(input.paths);
  const result = readOutput(
    { ...ran, stdout: diagnostics.join("\n") },
    planned
  );
  if (!result.ok) {
    return allIncomplete(input, result.reason);
  }
  const listed = await localInputs(
    root,
    files,
    "bun",
    planned,
    true,
    project.checkout
  );
  const checked = await validateInputs(root, project, input.paths, listed);
  let reason = checked.ok
    ? membershipChange(planned, checked.files)
    : checked.reason;
  if (result.stopped) {
    reason ??=
      "Bun stopped before checking types because a project input did not parse";
  }
  const findings = new Map<string, Finding[]>();
  for (const finding of result.located) {
    const file = finding.path.replaceAll(path.sep, "/");
    if (!planned.has(file)) {
      reason ??= `Bun reported ${finding.rule} in an unplanned file: ${file}`;
      continue;
    }
    const entry = { ...finding, path: file };
    const group = findings.get(file) ?? [];
    group.push(result.stopped ? unparsed(entry) : entry);
    findings.set(file, group);
  }
  return input.paths.map((file): FileOutcome => {
    const found = findings.get(file) ?? [];
    if (reason !== undefined) {
      return { findings: found, path: file, reason, status: "incomplete" };
    }
    return {
      findings: found,
      path: file,
      status: found.length === 0 ? "passed" : "findings",
    };
  });
};
