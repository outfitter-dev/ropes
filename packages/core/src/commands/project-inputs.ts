import type { Adapter } from "../adapters/adapter.ts";
import { toRootRelative } from "../config/root.ts";
import type { RopesConfig } from "../contracts/config.ts";
import type { Plan, Selection } from "../contracts/plan.ts";
import { probeAdapter, versionProblem } from "../runner/ready.ts";
import type { Operation } from "./command.ts";
import type { Prepared } from "./prepare.ts";
import { CopyError } from "./scratch.ts";
import type { GatheredSelection } from "./selection.ts";

interface ProjectSelection {
  readonly adapters: readonly Adapter[];
  readonly all: readonly string[];
  readonly selection: Selection;
}

/** A static command cannot start the compiler to establish a complete project plan. */
export const unlistedProject = (
  config: RopesConfig,
  adapters: readonly Adapter[]
): boolean =>
  adapters.some(
    (adapter) =>
      adapter.descriptor.project === undefined &&
      adapter.project?.(config) !== undefined
  );

const toolProblem = async (
  adapter: Adapter,
  root: string,
  tolerates?: string
) => {
  const { tool, versionRange } = adapter.descriptor;
  const probe = await probeAdapter(adapter, process.platform, root);
  return (
    probe.problem ??
    versionProblem(tool, probe.version, versionRange, tolerates)
  );
};

/** Setup can repair a missing preset. Leave compiler validation to the repaired copy. */
export const previewProjects = async ({
  adapters,
  config,
  plan,
  root,
  present,
}: Prepared) => {
  const files = new Set<string>();
  let active = false;
  for (const adapter of adapters) {
    const project = adapter.project?.(config);
    if (project === undefined) {
      continue;
    }
    active = true;
    for (const file of project.prerequisites) {
      const local = await toRootRelative(root.root, root.root, file);
      if (!local.ok || local.value !== file) {
        throw new CopyError(file);
      }
      files.add(file);
    }
    const batch = plan.batches.find(
      ({ adapter: id }) => id === adapter.descriptor.id
    );
    if (
      (await toolProblem(adapter, root.root, batch?.tolerates)) !== undefined
    ) {
      continue;
    }
    const inputs = await project
      .preview(root.root, present)
      .catch((error: unknown) => {
        throw new CopyError(
          `inputs for ${adapter.descriptor.id} (${String(error)})`
        );
      });
    if (!inputs.ok) {
      throw new CopyError(inputs.reason);
    }
    for (const file of inputs.files) {
      files.add(file);
    }
  }
  return { active, files };
};

const unbound = (tool: string) =>
  `${tool} did not provide a nonempty, read-only project`;

/**
 * A partial run cannot check a whole project, so the adapter gets no step.
 * An empty project keeps its file types in the default scope, and the other
 * tools still see the files they would see in a workspace run.
 */
const withoutProject = (adapter: Adapter, file: string): Adapter => ({
  ...adapter,
  descriptor: { ...adapter.descriptor, project: { file, inputs: new Set() } },
});

/** Bind explicit projects to their inputs without widening the Git selection for other engines. */
export const projectInputs = async (
  adapters: readonly Adapter[],
  selection: GatheredSelection,
  config: RopesConfig,
  options: {
    readonly root: string;
    readonly checkout: string;
    readonly strict: boolean;
    readonly ask: boolean;
  }
): Promise<Operation<ProjectSelection>> => {
  const result: Adapter[] = [];
  const all = new Set(selection.all);
  const omitted: string[] = [];
  for (const adapter of adapters) {
    const project = options.ask ? adapter.project?.(config) : undefined;
    if (project === undefined) {
      result.push(adapter);
      continue;
    }
    if (selection.selection.kind !== "workspace") {
      result.push(withoutProject(adapter, project.named.join(", ")));
      omitted.push(...project.named);
      continue;
    }
    const { descriptor } = adapter;
    const problem = await toolProblem(
      adapter,
      options.root,
      options.strict ? undefined : descriptor.tested
    );
    if (problem !== undefined) {
      return { error: problem, ok: false };
    }
    const bound = await project.resolve(
      options.root,
      selection.present,
      options.checkout
    );
    if (!bound.ok) {
      return { error: bound.message, ok: false };
    }
    // Each named project is its own engine. None may be empty, write, or
    // repeat another, so a pass in one cannot stand in for another.
    const named = new Set<string>();
    for (const { descriptor: engine } of bound.adapters) {
      const { project: program } = engine;
      if (
        program === undefined ||
        program.inputs.size === 0 ||
        engine.writes ||
        named.has(program.file)
      ) {
        return { error: unbound(descriptor.tool), ok: false };
      }
      named.add(program.file);
      for (const file of program.inputs) {
        all.add(file);
      }
    }
    if (named.size === 0) {
      return { error: unbound(descriptor.tool), ok: false };
    }
    result.push(...bound.adapters);
  }
  return {
    ok: true,
    value: {
      adapters: result,
      all: [...all],
      selection:
        selection.selection.kind === "workspace" || omitted.length === 0
          ? selection.selection
          : { ...selection.selection, omittedProjects: omitted },
    },
  };
};

/** For a command whose answer would mislead with the project checks missing. */
export const omittedProjectProblem = ({
  selection,
}: Plan): string | undefined =>
  selection.kind === "workspace" || selection.omittedProjects === undefined
    ? undefined
    : "Project checks require a workspace selection. Remove explicit paths or --changes.";

/** Check the final plan, even if policy removed every step for this project. */
export const omittedInput = (
  plan: Plan,
  adapters: readonly Adapter[]
): string | undefined => {
  for (const {
    descriptor: { project, id },
  } of adapters) {
    if (project === undefined) {
      continue;
    }
    const planned = new Set(
      plan.batches
        .filter(
          (batch) => batch.adapter === id && batch.project === project.file
        )
        .flatMap((batch) => batch.paths)
    );
    const missing = [...project.inputs].filter((input) => !planned.has(input));
    if (missing.length > 0) {
      return `Ropes policy omitted ${missing.length} input(s) of project ${project.file}: ${missing.slice(0, 3).join(", ")}. Check include, exclude, overrides and delegation.`;
    }
  }
  return undefined;
};
