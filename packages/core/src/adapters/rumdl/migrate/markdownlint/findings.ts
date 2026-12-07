import path from "node:path";

import { exec } from "../../../exec.ts";
import { whichLocal } from "../../../local.ts";
import type {
  AllowedCode,
  Occurrence,
  RanCode,
  ReplacedRun,
} from "../../../replaced.ts";
import { isScript } from "./names.ts";
import {
  allowWith,
  loadedBy,
  nestedConfigs,
  nestedRefusal,
  settingRefusal,
} from "./refusals.ts";
import { scriptReader } from "./script.ts";
import { findSource, PACKAGE, PACKAGE_KEY, runnerIn } from "./source.ts";

export const TOOL = "markdownlint";
const COMMAND = "markdownlint-cli2";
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
  command: readonly string[],
  root: string,
  paths: readonly string[]
): Promise<Parsed> => {
  // A leading colon names one file as it is, so no name is read as a glob.
  const { exitCode, stderr, stdout } = await exec(
    [...command, "--no-globs", ...paths.map((file) => `:${file}`)],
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

const NONE: AllowedCode = new Set();

const read = async (
  root: string,
  paths: readonly string[],
  allowed: AllowedCode,
  ran: RanCode[]
): Promise<ReplacedRun | null> => {
  const outside = paths.find((file) => path.isAbsolute(file));
  if (outside !== undefined) {
    return unread(`${outside} is not a path from the root`);
  }
  const script = allowed.has("config") ? scriptReader(ran) : undefined;
  const [source, nested] = await Promise.all([
    findSource(root, script),
    nestedConfigs(root, paths),
  ]);
  if (source.kind === "none" && nested.length === 0) {
    return null;
  }
  if (source.kind === "blocked") {
    return unread(
      source.script === undefined
        ? source.message
        : `${source.script} is a script, and a comparison does not run it. ${allowWith("config")}`
    );
  }
  const runner = await runnerIn(root, script);
  const extensions = allowed.has("extensions");
  const refused =
    (runner === undefined
      ? undefined
      : settingRefusal(runner.file, runner.table, extensions)) ??
    nestedRefusal(nested, script !== undefined);
  if (refused !== undefined) {
    return unread(refused);
  }
  const binary = whichLocal(COMMAND, root);
  if (binary === null) {
    return unread(`${COMMAND} is not installed in the repository or on PATH`);
  }
  // What the runner loads on its own from here on is named as well. It
  // passes over a script in a folder that has a rules file that is data.
  const data = new Set(
    nested.filter((file) => !isScript(file)).map(path.posix.dirname)
  );
  ran.push(
    ...nested
      .filter((file) => isScript(file) && !data.has(path.posix.dirname(file)))
      .map((file) => ({ file, kind: "config" as const })),
    ...(runner !== undefined && loadedBy(runner.table).length > 0
      ? [{ file: runner.file, kind: "extensions" as const }]
      : [])
  );
  // The runner reads its table in the package manifest only when pointed at it.
  const command =
    runner?.file === PACKAGE
      ? [binary, "--config", PACKAGE, "--configPointer", `/${PACKAGE_KEY}`]
      : [binary];
  const findings: Occurrence[] = [];
  for (let from = 0; from < paths.length; from += CHUNK) {
    // One start at a time: the runner is not known to be safe side by side.
    // eslint-disable-next-line no-await-in-loop
    const one = await start(command, root, paths.slice(from, from + CHUNK));
    if (!one.ok) {
      return unread(one.reason);
    }
    findings.push(...one.findings);
  }
  return { findings, ok: true, tool: TOOL };
};

/**
 * The old Markdown linter's findings on `paths`, from the repository's own
 * install and its own config. Null when the repository has no config for
 * it, at the root or above any of `paths`. A config that is a script is run
 * only when `allowed` has `config`, and a runner whose settings name code to
 * load only when it has `extensions`. What ran for that reason is named.
 */
export const oldFindings = async (
  root: string,
  paths: readonly string[],
  allowed: AllowedCode = NONE
): Promise<ReplacedRun | null> => {
  const ran: RanCode[] = [];
  const run = await read(root, paths, allowed, ran);
  return run === null || ran.length === 0 ? run : { ...run, ran };
};
