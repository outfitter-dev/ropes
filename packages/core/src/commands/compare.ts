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
import type { ExitCode } from "../contracts/result.ts";
import { toStep } from "../policy/batches.ts";
import { wantedAt } from "../policy/packs.ts";
import type { WantedAt } from "../policy/packs.ts";
import { renderCompare } from "../render/compare.ts";
import { probeAdapter, versionProblem } from "../runner/ready.ts";
import type { Command, Operation, ReadRequest } from "./command.ts";
import { prepare } from "./prepare.ts";
import type { CommandDeps, Prepared } from "./prepare.ts";
import { toolIgnores } from "./tool-ignores.ts";

const runs = (entry: PlannedPath, id: string): boolean =>
  entry.skipped === undefined &&
  entry.steps.some((step) => step.adapter === id && step.setup !== true);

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

interface Asked {
  readonly adapter: Adapter;
  readonly on: boolean;
  readonly mine: ReadonlySet<string>;
}

/**
 * Why `check` would not run the tool as installed, by the probe and the
 * version range the runner uses. A list from such a tool says nothing about
 * the tool the plan asks for, so it is not compared. A check that is on and
 * handed no file has no planned step, and is held to its registered range.
 */
const unfit = async (
  { adapter, on }: Asked,
  { plan }: Prepared,
  strict: boolean
): Promise<string | undefined> => {
  const { id } = adapter.descriptor;
  const planned = plan.paths
    .flatMap((entry) => entry.steps)
    .find((step) => step.adapter === id && step.setup !== true);
  if (planned === undefined && !on) {
    return undefined;
  }
  const { tolerates, tool, versionRange } =
    planned ?? toStep(adapter.descriptor);
  const found = await probeAdapter(adapter, process.platform, plan.root);
  return (
    found.problem ??
    versionProblem(
      tool,
      found.version,
      versionRange,
      planned === undefined && strict ? undefined : tolerates
    )
  );
};

const unread = (
  { id, tool }: Adapter["descriptor"],
  reason: string
): ComparedTool => ({
  adapter: id,
  both: 0,
  reason,
  ropesOnly: [],
  status: "incomplete",
  tool,
  toolOnly: [],
});

const compareOne = async (
  asked: Asked,
  prepared: Prepared,
  planned: ReadonlyMap<string, PlannedPath>,
  strict: boolean
): Promise<ComparedTool | NotCompared | null> => {
  const { adapter, mine, on } = asked;
  const { plan, root } = prepared;
  const { id, tool } = adapter.descriptor;
  if (adapter.covers === undefined) {
    return on ? { adapter: id, reason: NO_LIST, tool } : null;
  }
  const problem = await unfit(asked, prepared, strict);
  if (problem !== undefined) {
    return unread(adapter.descriptor, problem);
  }
  const named = plan.selection.kind === "paths" ? plan.selection.paths : [];
  const listed = await adapter.covers(root.root, named);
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
    adapter: id,
    both: listed.files.length - toolOnly.length,
    ropesOnly,
    status: toolOnly.length + ropesOnly.length === 0 ? "same" : "differs",
    tool,
    toolOnly,
  };
};

/**
 * Sets the files each tool checks when it runs on its own beside the files
 * the plan hands it. It asks the tools for their lists and runs no check, so
 * it writes nothing and reports no finding of theirs.
 */
export const runCompare = async (
  request: ReadRequest,
  deps: CommandDeps
): Promise<Operation<CompareReport>> => {
  const prepared = await prepare(request, deps, true, undefined, toolIgnores);
  if (!prepared.ok) {
    return prepared;
  }
  const { adapters, config, plan, present } = prepared.value;
  const planned = new Map(plan.paths.map((entry) => [entry.path, entry]));
  const there = new Set(present);
  const answers = await Promise.all(
    adapters.map((adapter) => {
      // A file Ropes keeps is planned before it exists. No tool lists it.
      const mine = new Set(
        plan.paths
          .filter((entry) => runs(entry, adapter.descriptor.id))
          .map((entry) => entry.path)
          .filter((file) => there.has(file))
      );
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
        request.strict === true
      );
    })
  );
  const compared: ComparedTool[] = [];
  const notCompared: NotCompared[] = [];
  for (const answer of answers) {
    if (answer !== null && "status" in answer) {
      compared.push(answer);
    } else if (answer !== null) {
      notCompared.push(answer);
    }
  }
  return {
    ok: true,
    value: { compared, notCompared, schemaVersion: SCHEMA_VERSION },
  };
};

/** Incomplete wins, then a difference, then the same files everywhere. */
export const compareExitCode = ({ compared }: CompareReport): ExitCode => {
  if (compared.some(({ status }) => status === "incomplete")) {
    return EXIT_CODE.incomplete;
  }
  return compared.some(({ status }) => status === "differs")
    ? EXIT_CODE.findings
    : EXIT_CODE.clean;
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
