import { availableParallelism } from "node:os";

import type { Adapter } from "../adapters/adapter.ts";
import type {
  CompareReport,
  ComparedTool,
  NotCompared,
  ToolOnly,
} from "../contracts/compare.ts";
import { SCHEMA_VERSION } from "../contracts/plan.ts";
import type { PlannedPath } from "../contracts/plan.ts";
import { EXIT_CODE } from "../contracts/result.ts";
import { wantedAt } from "../policy/packs.ts";
import type { WantedAt } from "../policy/packs.ts";
import { renderCompare } from "../render/compare.ts";
import { runConcurrent } from "../runner/concurrent.ts";
import type { Command, Operation, ReadRequest } from "./command.ts";
import { adoptionGates } from "./compare-adoption.ts";
import { allowing, NO_NAME } from "./compare-allow.ts";
import { compareFindings, handedTo } from "./compare-findings.ts";
import { rowOf, unfit } from "./compare-fit.ts";
import type { Asked } from "./compare-fit.ts";
import { compareRules } from "./compare-rules.ts";
import { compareExitCode, verdictOf } from "./compare-verdict.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps, Prepared } from "./prepare.ts";
import { omittedProjectProblem } from "./project-inputs.ts";
import { toolIgnores } from "./tool-ignores.ts";

/** Why Ropes does not hand `file` to the adapter, though its tool reads it. */
const leftOut = (
  file: string,
  { descriptor }: Adapter,
  wanted: WantedAt,
  planned: ReadonlyMap<string, PlannedPath>
): ToolOnly => {
  // The file's own policy decides, so an override that switches the check
  // off for a folder is named as the reason for the files under it.
  if (!wanted.on) {
    const { source } = wanted;
    return {
      path: file,
      ...(source === undefined ? {} : { source }),
      why: "off",
    };
  }
  const entry = planned.get(file);
  if (entry === undefined) {
    return { path: file, why: "unseen" };
  }
  if (entry.skipped !== undefined) {
    const { reason, source } = entry.skipped;
    return { path: file, source, why: reason };
  }
  const [domain] = descriptor.enabledBy.split(".");
  const handed = entry.delegated?.find(({ domains }) =>
    domains.some((name) => name === domain)
  );
  return handed === undefined
    ? { path: file, why: "no-step" }
    : { path: file, source: handed.source, why: "delegated" };
};

const NO_LIST = "the tool cannot list the files it checks on its own";

const unread = (
  descriptor: Adapter["descriptor"],
  reason: string
): ComparedTool => ({
  ...rowOf(descriptor),
  both: 0,
  reason,
  ropesOnly: [],
  status: "incomplete",
  tool: descriptor.tool,
  toolOnly: [],
});

const compareOne = async (
  asked: Asked,
  prepared: Prepared,
  planned: ReadonlyMap<string, PlannedPath>,
  request: ReadRequest
): Promise<ComparedTool | NotCompared | null> => {
  const { adapter, mine, on } = asked;
  const { plan, root } = prepared;
  const { id, tool } = adapter.descriptor;
  const project =
    on &&
    (adapter.descriptor.project !== undefined ||
      request.requireAdapters?.includes(id) === true)
      ? adapter.projectCoverage
      : undefined;
  if (project !== undefined && plan.selection.kind !== "workspace") {
    return unread(
      adapter.descriptor,
      "Project coverage requires the whole workspace."
    );
  }
  const list =
    project === undefined
      ? adapter.covers
      : () => project(root.root, prepared.present);
  if (list === undefined) {
    return on ? { ...rowOf(adapter.descriptor), reason: NO_LIST, tool } : null;
  }
  const problem = await unfit(asked, prepared, request.strict === true);
  if (problem !== undefined) {
    return unread(adapter.descriptor, problem);
  }
  const named = plan.selection.kind === "paths" ? plan.selection.paths : [];
  const listed = await list(root.root, named);
  if (!listed.ok) {
    // A tool the repository does not use is not a comparison that failed.
    return on ? unread(adapter.descriptor, listed.reason) : null;
  }
  const theirs = new Set(listed.files);
  const wanted = wantedAt(adapter.descriptor, prepared.config);
  const toolOnly = listed.files
    .filter((file) => !mine.has(file))
    .map((file) => leftOut(file, adapter, wanted(file), planned));
  const ropesOnly = [...mine].filter((file) => !theirs.has(file)).toSorted();
  return {
    ...rowOf(adapter.descriptor),
    both: listed.files.length - toolOnly.length,
    ropesOnly,
    status: toolOnly.length + ropesOnly.length === 0 ? "same" : "differs",
    tool,
    toolOnly,
  };
};

/** A request that names its gates or code grants badly is refused before planning. */
const requestProblem = (request: ReadRequest): string | undefined => {
  if (
    [...(request.requireAdapters ?? []), ...(request.keepGates ?? [])].some(
      (name) => name.trim() === ""
    ) ||
    request.requireAdapters?.length === 0 ||
    request.keepGates?.length === 0
  ) {
    return "Adoption gate names must be nonempty.";
  }
  if (
    request.requireAdapters?.some(
      (name) => request.keepGates?.includes(name) === true
    ) === true
  ) {
    return "A gate cannot be both required and retained.";
  }
  return request.allowCode?.length === 0 ? NO_NAME : undefined;
};

/**
 * Sets the files each tool checks when it runs on its own beside the files
 * the plan hands it, by asking the tools for their lists. Where a check
 * took over from another engine that is still set up, both then run as
 * checks and their findings are set side by side. It writes nothing. The old
 * engine runs the repository's code only where the request allows it.
 */
export const runCompare = async (
  request: ReadRequest,
  deps: CommandDeps
): Promise<Operation<CompareReport>> => {
  const refused = requestProblem(request);
  if (refused !== undefined) {
    return { error: refused, ok: false };
  }
  const prepared = await prepare(request, deps, true, undefined, toolIgnores);
  if (!prepared.ok) {
    return prepared;
  }
  const { adapters, config, plan, present } = prepared.value;
  const partial = omittedProjectProblem(plan);
  if (partial !== undefined) {
    return { error: partial, ok: false };
  }
  const allow = allowing(request.allowCode, adapters, config.compare);
  if (!allow.ok) {
    return allow;
  }
  const planned = new Map(plan.paths.map((entry) => [entry.path, entry]));
  const there = new Set(present);
  // Each check here may start a whole compiler or linter. Bound them like a
  // check run does, so a repository with many projects does not run out of memory.
  const answers = await runConcurrent(
    adapters,
    availableParallelism(),
    (adapter) => {
      // A file Ropes keeps is planned before it exists. No tool lists it.
      const mine = new Set(handedTo(adapter, prepared.value, there));
      // Policy decides whether a failed list matters. A check that is on
      // for a file of the run may still be handed none, when `include`
      // leaves its files out.
      const wanted = wantedAt(adapter.descriptor, config);
      const on =
        mine.size > 0 || plan.paths.some(({ path }) => wanted(path).on);
      return compareOne(
        { adapter, mine, on },
        prepared.value,
        planned,
        request
      );
    }
  );
  const [findings, rules] = await Promise.all([
    compareFindings(prepared.value, there, request.strict === true, allow.of),
    compareRules(prepared.value, there, request.strict === true, allow.of),
  ]);
  const compared: ComparedTool[] = [];
  const notCompared: NotCompared[] = [];
  for (const answer of answers) {
    if (answer !== null && "status" in answer) {
      compared.push(answer);
    } else if (answer !== null) {
      notCompared.push(answer);
    }
  }
  const adoption = adoptionGates(request, {
    compared,
    findings,
    notCompared,
    rules,
  });
  return {
    ok: true,
    value: {
      ...(request.allowCode === undefined
        ? {}
        : { allowedCode: [...new Set(request.allowCode)] }),
      ...(adoption === undefined ? {} : { adoption }),
      compared,
      findings,
      notCompared,
      rules,
      schemaVersion: SCHEMA_VERSION,
      verdict: verdictOf({ compared, findings, rules }, adoption),
    },
  };
};

export const compare =
  (deps: CommandDeps): Command =>
  async (request) => {
    const ran = await runCompare(request, deps);
    if (!ran.ok) {
      return { error: `rope: ${ran.error}`, exitCode: EXIT_CODE.incomplete };
    }
    return {
      exitCode: compareExitCode(ran.value),
      output: request.json
        ? JSON.stringify(ran.value, null, 2)
        : renderCompare(ran.value),
    };
  };
