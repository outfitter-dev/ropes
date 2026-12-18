import { READABLE_SCHEMA_VERSIONS, SCHEMA_VERSION } from "./plan.ts";

type Doc = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Doc =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const records = (value: unknown): readonly Doc[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];

const items = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.map((item: unknown): unknown => item) : [];

const readable = (version: unknown): boolean =>
  typeof version === "number" && READABLE_SCHEMA_VERSIONS.includes(version);

/** `adapter\0path` to the project of the version 8 batch that checked it. */
type Projects = ReadonlyMap<string, string>;

const keyOf = (adapter: string, file: string): string => `${adapter}\0${file}`;

/**
 * Version 8 named a project only on its batch. A file sat in at most one
 * batch per adapter then, so adapter and path find the project exactly.
 */
const projectsOf = (plan: Doc): Projects => {
  const found = new Map<string, string>();
  for (const batch of records(plan.batches)) {
    const { adapter, paths, project } = batch;
    if (typeof adapter !== "string" || typeof project !== "string") {
      continue;
    }
    for (const file of items(paths)) {
      if (typeof file === "string") {
        found.set(keyOf(adapter, file), project);
      }
    }
  }
  return found;
};

const tagged = (projects: Projects, file: unknown, step: Doc): Doc => {
  if (
    typeof file !== "string" ||
    typeof step.adapter !== "string" ||
    step.project !== undefined
  ) {
    return step;
  }
  const project = projects.get(keyOf(step.adapter, file));
  return project === undefined ? step : { ...step, project };
};

/**
 * Tags each step that is a record and keeps every other entry where it is,
 * so the schema still rejects a malformed entry instead of losing it.
 */
const tagAll = (projects: Projects, file: unknown, steps: unknown): unknown =>
  Array.isArray(steps)
    ? items(steps).map((step) =>
        isRecord(step) ? tagged(projects, file, step) : step
      )
    : steps;

/** Appends `item` unless an equal one exists, and returns its index. */
const indexIn = (list: unknown[], seen: Map<string, number>, item: unknown) => {
  const text = JSON.stringify(item);
  const known = seen.get(text);
  if (known !== undefined) {
    return known;
  }
  list.push(item);
  seen.set(text, list.length - 1);
  return list.length - 1;
};

/**
 * A wire plan shares step profiles across paths, so a path whose steps gain
 * a project moves to a profile of its own instead of editing a shared one.
 */
const upgradeWirePlan = (plan: Doc, projects: Projects): Doc => {
  if (!Array.isArray(plan.paths)) {
    return plan;
  }
  const profiles = items(plan.profiles);
  const stepProfiles = items(plan.stepProfiles);
  const profileSeen = new Map<string, number>();
  const stepsSeen = new Map<string, number>();
  for (const [index, item] of profiles.entries()) {
    profileSeen.set(JSON.stringify(item), index);
  }
  for (const [index, item] of stepProfiles.entries()) {
    stepsSeen.set(JSON.stringify(item), index);
  }
  const paths = items(plan.paths).map((entry) => {
    if (!isRecord(entry)) {
      return entry;
    }
    const profile =
      typeof entry.profile === "number" ? profiles[entry.profile] : undefined;
    if (!isRecord(profile) || typeof profile.steps !== "number") {
      return entry;
    }
    const steps = stepProfiles[profile.steps];
    const next = tagAll(projects, entry.path, steps);
    if (JSON.stringify(next) === JSON.stringify(steps)) {
      return entry;
    }
    const stepIndex = indexIn(stepProfiles, stepsSeen, next);
    const profileIndex = indexIn(profiles, profileSeen, {
      ...profile,
      steps: stepIndex,
    });
    return { ...entry, profile: profileIndex };
  });
  return { ...plan, paths, profiles, stepProfiles };
};

const upgradePlan = (plan: Doc, projects: Projects): Doc => {
  if (projects.size === 0) {
    return plan;
  }
  if ("profiles" in plan) {
    return upgradeWirePlan(plan, projects);
  }
  if (!Array.isArray(plan.paths)) {
    return plan;
  }
  const paths = items(plan.paths).map((entry) =>
    isRecord(entry)
      ? { ...entry, steps: tagAll(projects, entry.path, entry.steps) }
      : entry
  );
  return { ...plan, paths };
};

const upgradeSteps = (steps: unknown, projects: Projects): unknown =>
  projects.size === 0 || !Array.isArray(steps)
    ? steps
    : items(steps).map((step) =>
        isRecord(step) ? tagged(projects, step.path, step) : step
      );

/**
 * Lifts a plan or result written under an earlier readable schema to the
 * current version. Version 8 named a project only on its batch, so its steps
 * take that project here, and a project's evidence keeps one identity
 * whether a step passed, found something or did not run. Anything else is
 * returned as it came, so an unknown version still fails as unknown.
 */
export const upgradeReadable = (input: unknown): unknown => {
  if (!isRecord(input) || !readable(input.schemaVersion)) {
    return input;
  }
  if (input.schemaVersion === SCHEMA_VERSION) {
    return input;
  }
  const { plan } = input;
  if (plan === undefined) {
    return {
      ...upgradePlan(input, projectsOf(input)),
      schemaVersion: SCHEMA_VERSION,
    };
  }
  if (!isRecord(plan) || plan.schemaVersion !== input.schemaVersion) {
    return input;
  }
  const projects = projectsOf(plan);
  return {
    ...input,
    plan: { ...upgradePlan(plan, projects), schemaVersion: SCHEMA_VERSION },
    schemaVersion: SCHEMA_VERSION,
    steps: upgradeSteps(input.steps, projects),
  };
};
