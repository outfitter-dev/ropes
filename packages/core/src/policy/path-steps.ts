import type { AdapterDescriptor } from "../adapters/adapter.ts";
import type { PlanStep, PolicyValue } from "../contracts/plan.ts";
import { inRunOrder, toStep } from "./batches.ts";

/**
 * Keep the original file types for default scope. Project membership changes
 * only the project's own steps. No other tool inherits an ignored input.
 */
export const projectScope = (descriptors: readonly AdapterDescriptor[]) => {
  const projects = descriptors.filter(({ project }) => project !== undefined);
  const defaults =
    projects.length === 0
      ? descriptors
      : descriptors.map(({ project: _project, ...descriptor }) => descriptor);
  return (path: string, hidden: boolean) => {
    const member = projects.find(
      ({ project }) => project?.inputs.has(path) === true
    )?.project;
    const onlyProject = member !== undefined && hidden;
    return {
      defaultDescriptors: onlyProject ? [] : defaults,
      descriptors:
        projects.length === 0
          ? descriptors
          : descriptors.filter(({ project }) =>
              project === undefined ? !onlyProject : project.inputs.has(path)
            ),
      member,
    };
  };
};

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot);
};

export const stepsFor = (
  path: string,
  policy: readonly PolicyValue[],
  descriptors: readonly AdapterDescriptor[]
): PlanStep[] => {
  const extension = extensionOf(path);
  const keysSet = (to: boolean): Set<string> =>
    new Set(
      policy
        .filter((setting) => setting.value === to)
        .map((setting) => setting.key)
    );
  const off = keysSet(false);
  const on = keysSet(true);
  const selected = inRunOrder(descriptors).filter(
    (descriptor) =>
      (descriptor.project?.inputs.has(path) === true ||
        descriptor.extensions.includes("*") ||
        descriptor.extensions.includes(extension) ||
        descriptor.owns?.includes(path) === true) &&
      (descriptor.pathPrefixes === undefined ||
        descriptor.pathPrefixes.some((prefix) => path.startsWith(prefix))) &&
      (descriptor.optIn === true
        ? on.has(descriptor.enabledBy)
        : !off.has(descriptor.enabledBy))
  );
  const formatted = selected.some(
    (descriptor) => descriptor.formats === true || descriptor.setup === true
  );
  return selected
    .filter((descriptor) => !formatted || descriptor.fallbackFormat !== true)
    .map(toStep);
};

/**
 * The steps of one path. A file Ropes writes whole, such as a preset, is
 * part of the setup, and only `doctor --fix` writes the setup. So a step of
 * another adapter may read such a file and never write it. A root config is
 * a person's file, and stays theirs to fix.
 */
export const guarded = (
  path: string,
  steps: readonly PlanStep[],
  descriptors: readonly AdapterDescriptor[]
): PlanStep[] => {
  const whole = descriptors.some(
    (descriptor) =>
      descriptor.setup === true &&
      descriptor.owns?.includes(path) === true &&
      descriptor.layers?.[path] !== "root" &&
      steps.some((step) => step.adapter === descriptor.id)
  );
  if (!whole) {
    return [...steps];
  }
  const formatters = new Set(
    descriptors
      .filter((descriptor) => descriptor.formats === true)
      .map((descriptor) => descriptor.id)
  );
  return steps
    .filter((step) => step.setup === true || !formatters.has(step.adapter))
    .map((step) =>
      step.setup !== true && step.writes ? { ...step, writes: false } : step
    );
};
