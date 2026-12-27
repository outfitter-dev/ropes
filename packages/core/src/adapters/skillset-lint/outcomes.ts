import type { FileOutcome, StepInput } from "../adapter.ts";
import { allIncomplete } from "../batch.ts";
import type { LintRun } from "./report.ts";

const SHOWN = 5;

const named = (files: readonly string[]): string =>
  files.length > SHOWN
    ? `${files.slice(0, SHOWN).join(", ")} and ${files.length - SHOWN} more`
    : files.join(", ");

/**
 * One answer for each planned file. A finding about a file that is not in the
 * plan has no answer to sit in, and leaving it out would report a pass, so
 * the run is incomplete and names the file.
 */
export const answer = (
  run: LintRun,
  input: StepInput
): readonly FileOutcome[] => {
  if (!run.ok) {
    return allIncomplete(input, run.reason);
  }
  const planned = new Set(input.paths);
  const elsewhere = [
    ...new Set(
      run.findings.flatMap(({ path }) => (planned.has(path) ? [] : [path]))
    ),
  ];
  const reason =
    run.unfinished ??
    (elsewhere.length === 0
      ? undefined
      : `skillset also reported findings in files this run did not select: ${named(elsewhere)}`);
  return input.paths.map((path): FileOutcome => {
    const findings = run.findings.filter((finding) => finding.path === path);
    if (reason !== undefined) {
      return { findings, path, reason, status: "incomplete" };
    }
    return {
      findings,
      path,
      status: findings.length === 0 ? "passed" : "findings",
    };
  });
};
