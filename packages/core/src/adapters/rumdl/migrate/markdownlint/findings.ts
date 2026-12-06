import path from "node:path";

import { exec } from "../../../exec.ts";
import { whichLocal } from "../../../local.ts";
import type { Occurrence, ReplacedRun } from "../../../replaced.ts";
import { CONFIG_FILES, findSource, present, runnerIn } from "./source.ts";

const TOOL = "markdownlint";
const COMMAND = "markdownlint-cli2";
/** Runner files the old linter also reads in the folder of a file it lints. */
const NESTED = CONFIG_FILES.filter((name) => name.includes("-cli2"));
/** Paths for one start, well under any limit on a command line. */
const CHUNK = 200;

/**
 * One finding as the old runner prints it by default: the path as it was
 * given, the line, a column for some rules, a severity in newer releases,
 * then the rule's names with its id first.
 */
const FINDING =
  /^(?<file>.+?):(?<line>\d+)(?::\d+)? (?:(?:error|warning) )?(?<rule>[^\s/]+)(?:\/\S+)? /u;
const SUMMARY = /^Summary: (?<count>\d+) issues? in/mu;

const unread = (reason: string): ReplacedRun => ({
  ok: false,
  reason,
  tool: TOOL,
});

/**
 * Why the runner cannot be started as a check that prints what Ropes can
 * read. A setting that makes it fix files would write, and a setting that
 * changes its output leaves nothing to read.
 */
const refusal = async (
  root: string,
  paths: readonly string[]
): Promise<string | undefined> => {
  const runner = await runnerIn(root);
  if (runner?.table.fix === true) {
    return `\`fix\` in ${runner.file} makes ${COMMAND} write, and a comparison writes nothing`;
  }
  if (runner?.table.outputFormatters !== undefined) {
    return `\`outputFormatters\` in ${runner.file} changes what ${COMMAND} prints`;
  }
  const folders = [...new Set(paths.map((file) => path.posix.dirname(file)))]
    .filter((folder) => folder !== ".")
    .toSorted();
  const nested = await Promise.all(
    folders.map(async (folder) => {
      const found = await present(path.join(root, folder), NESTED);
      return found.map((name) => `${folder}/${name}`);
    })
  );
  const [first] = nested.flat();
  return first === undefined
    ? undefined
    : `${first} sets ${COMMAND} up for one folder, and Ropes did not read what it would do`;
};

type Parsed =
  | { readonly ok: true; readonly findings: readonly Occurrence[] }
  | { readonly ok: false; readonly reason: string };

/**
 * Reads one run. Every finding must name a file of the run, and the count
 * the runner prints must be the number of findings read, so a line in a
 * form this does not know leaves the run unread and never short.
 */
export const parseRun = (text: string, paths: readonly string[]): Parsed => {
  const asked = new Set(paths);
  const findings: Occurrence[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const { file, line: at, rule } = FINDING.exec(line)?.groups ?? {};
    if (file !== undefined && at !== undefined && rule !== undefined) {
      const normal = path.posix.normalize(file);
      if (asked.has(normal)) {
        findings.push({
          line: Number(at),
          path: normal,
          rule: rule.toUpperCase(),
        });
      }
    }
  }
  const count = SUMMARY.exec(text)?.groups?.count;
  if (count === undefined) {
    return { ok: false, reason: `${COMMAND} printed no summary to check` };
  }
  return Number(count) === findings.length
    ? { findings, ok: true }
    : {
        ok: false,
        reason: `${COMMAND} counted ${count} findings, and ${findings.length} could be read`,
      };
};

const start = async (
  binary: string,
  root: string,
  paths: readonly string[]
): Promise<Parsed> => {
  // A leading colon names one file as it is, so no name is read as a glob.
  const { exitCode, stderr, stdout } = await exec(
    [binary, "--no-globs", ...paths.map((file) => `:${file}`)],
    root
  );
  if (exitCode !== 0 && exitCode !== 1) {
    const detail = stderr.trim().split("\n")[0] ?? "";
    return {
      ok: false,
      reason: `${COMMAND} exited ${exitCode}: ${detail === "" ? "no message" : detail}`,
    };
  }
  return parseRun(`${stdout}\n${stderr}`, paths);
};

/**
 * The old Markdown linter's findings on `paths`, from the repository's own
 * install and its own config. Null when the repository has no config for
 * it. A config that is a script is not run.
 */
export const oldFindings = async (
  root: string,
  paths: readonly string[]
): Promise<ReplacedRun | null> => {
  const source = await findSource(root);
  if (source.kind === "none") {
    return null;
  }
  if (source.kind === "blocked") {
    return unread(source.message);
  }
  const refused = await refusal(root, paths);
  if (refused !== undefined) {
    return unread(refused);
  }
  const binary = whichLocal(COMMAND, root);
  if (binary === null) {
    return unread(`${COMMAND} is not installed in the repository or on PATH`);
  }
  const findings: Occurrence[] = [];
  for (let from = 0; from < paths.length; from += CHUNK) {
    // One start at a time: the runner is not known to be safe side by side.
    // eslint-disable-next-line no-await-in-loop
    const ran = await start(binary, root, paths.slice(from, from + CHUNK));
    if (!ran.ok) {
      return unread(ran.reason);
    }
    findings.push(...ran.findings);
  }
  return { findings, ok: true, tool: TOOL };
};
