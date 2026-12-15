import type { Adapter } from "../adapters/adapter.ts";
import type { RopesConfig } from "../contracts/config.ts";
import type { Plan } from "../contracts/plan.ts";
import { probeAdapter, versionProblem } from "../runner/ready.ts";
import type { Operation } from "./command.ts";
import type { GatheredSelection } from "./selection.ts";

interface ProjectSelection {
  readonly adapters: readonly Adapter[];
  readonly all: readonly string[];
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
  for (const adapter of adapters) {
    const resolve = options.ask
      ? adapter.project?.(config)?.resolve
      : undefined;
    if (resolve === undefined) {
      result.push(adapter);
      continue;
    }
    if (selection.selection.kind !== "workspace") {
      return {
        error:
          "Project checks require a workspace selection. Remove explicit paths or --changes.",
        ok: false,
      };
    }
    const { descriptor } = adapter;
    const probe = await probeAdapter(adapter, process.platform, options.root);
    const problem =
      probe.problem ??
      versionProblem(
        descriptor.tool,
        probe.version,
        descriptor.versionRange,
        options.strict ? undefined : descriptor.tested
      );
    if (problem !== undefined) {
      return { error: problem, ok: false };
    }
    const bound = await resolve(
      options.root,
      selection.present,
      options.checkout
    );
    if (!bound.ok) {
      return { error: bound.message, ok: false };
    }
    const { project } = bound.adapter.descriptor;
    if (
      project === undefined ||
      project.inputs.size === 0 ||
      bound.adapter.descriptor.writes
    ) {
      return {
        error: `${descriptor.tool} did not provide a nonempty, read-only project`,
        ok: false,
      };
    }
    for (const file of project.inputs) {
      all.add(file);
    }
    result.push(bound.adapter);
  }
  return { ok: true, value: { adapters: result, all: [...all] } };
};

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
        .filter((batch) => batch.adapter === id)
        .flatMap((batch) => batch.paths)
    );
    const missing = [...project.inputs].filter((input) => !planned.has(input));
    if (missing.length > 0) {
      return `Ropes policy omitted ${missing.length} input(s) of project ${project.file}: ${missing.slice(0, 3).join(", ")}. Check include, exclude, overrides and delegation.`;
    }
  }
  return undefined;
};
