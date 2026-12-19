import type { Finding } from "../../contracts/finding.ts";
import type { FileOutcome, StepInput } from "../adapter.ts";
import { allIncomplete } from "../batch.ts";
import { exec } from "../exec.ts";
import { whichLocal } from "../local.ts";
import { parseKnipReports } from "./reports.ts";

const ID = "knip";

/** Locates `knip` locally in the repository first, then on PATH. */
export const locate = (command: string, root?: string): string | null =>
  (root === undefined ? null : whichLocal(command, root)) ??
  whichLocal(command);

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

const formatUnplannedNote = (unplanned: readonly Finding[]): string => {
  const byFile = new Map<string, string[]>();
  for (const finding of unplanned) {
    const list = byFile.get(finding.path) ?? [];
    list.push(finding.rule);
    byFile.set(finding.path, list);
  }
  const summary = [...byFile.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .slice(0, 10)
    .map(([file, rules]) => `${file} (${[...new Set(rules)].join(", ")})`)
    .join("; ");
  const extra = byFile.size > 10 ? ` (+${byFile.size - 10} more files)` : "";
  return `knip also reported ${unplanned.length} finding${unplanned.length === 1 ? "" : "s"} in files outside Ropes' include: ${summary}${extra}.`;
};

/** Collect issues and configuration hints in one workspace analysis. */
export const runKnip = async (
  command: string,
  input: StepInput
): Promise<FileOutcome[]> => {
  const binary = locate(command, input.root);
  if (binary === null) {
    return allIncomplete(
      input,
      `${command} is not installed in the repository or on PATH`
    );
  }
  const { exitCode, stderr, stdout } = await exec(
    [
      binary,
      "--reporter",
      "json",
      "--reporter",
      "github-actions",
      "--no-progress",
    ],
    input.root
  );
  if (exitCode !== 0 && exitCode !== 1) {
    const detail = firstLine(stderr) || firstLine(stdout) || "no message";
    return allIncomplete(input, `${ID} exited ${exitCode}: ${detail}`);
  }
  const parsed = parseKnipReports(stdout, ID);
  if (!parsed.ok) {
    const detail = firstLine(stderr);
    return allIncomplete(
      input,
      `${parsed.message}${detail === "" ? "" : `: ${detail}`}`
    );
  }
  if (exitCode === 1 && parsed.findings.length === 0) {
    const detail = firstLine(stderr) || "no issues reported";
    return allIncomplete(
      input,
      `${ID} exited 1 without reporting findings: ${detail}`
    );
  }
  const planned = new Set(input.paths);
  const byPath = new Map<string, Finding[]>(
    input.paths.map((file) => [file, []])
  );
  const unplanned: Finding[] = [];
  for (const finding of parsed.findings) {
    const bucket = byPath.get(finding.path);
    if (bucket !== undefined && planned.has(finding.path)) {
      bucket.push(finding);
    } else {
      unplanned.push(finding);
    }
  }
  const unplannedNote =
    unplanned.length === 0 ? undefined : formatUnplannedNote(unplanned);
  return input.paths.map((file, index) => {
    const findings = (byPath.get(file) ?? []).toSorted(
      (a, b) => a.range.start.line - b.range.start.line
    );
    const reason = index === 0 ? unplannedNote : undefined;
    return {
      findings,
      path: file,
      ...(reason === undefined ? {} : { reason }),
      status: findings.length > 0 ? "findings" : "passed",
    };
  });
};
