import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { AdapterDescriptor } from "../../adapters/adapter.ts";
import type { CleanupPolicy, CleanupScan } from "../../contracts/cleanup.ts";
import type { Plan } from "../../contracts/plan.ts";
import { compileGlobs } from "../../policy/glob.ts";
import { runPlan } from "../../runner/run.ts";
import { prepare } from "../prepare.ts";
import type { CommandDeps } from "../prepare.ts";
import { unlistedProject } from "../project-inputs.ts";
import { generatedAt } from "./git.ts";
import type { Entry } from "./git.ts";
import { materialize } from "./materialize.ts";

const validateScope = async (
  root: string,
  entries: readonly Entry[],
  policy: CleanupPolicy,
  descriptor: AdapterDescriptor,
  plan: Plan,
  generated: ReadonlySet<string>
): Promise<void> => {
  const matches = compileGlobs(policy.scope);
  const scope = descriptor.ruleScopes?.[policy.rule];
  const ignores = compileGlobs(scope?.ignores ?? []);
  const applicable = compileGlobs(scope?.files ?? ["**"]);
  const selected = entries.filter(({ file }) => matches(file));
  await Promise.all(
    selected.map(async ({ file }) => {
      if (!file.endsWith(".json")) {
        throw new Error(
          `Unsupported occurrence scope at ${file}. This migration supports compiler config files only.`
        );
      }
      if (
        ignores(file) ||
        !applicable(file) ||
        !plan.batches.some(
          (batch) =>
            batch.paths.includes(file) &&
            batch.rules?.includes(policy.rule) === true
        )
      ) {
        // A kept file is planned despite its mark, so the mark is the cause
        // only when the plan left the file out. Leaving it out quietly would
        // let a later commit clear accepted debt by marking the file.
        throw new Error(
          generated.has(file) &&
            !plan.batches.some((batch) => batch.paths.includes(file))
            ? `${file} has incomplete migration coverage. Its commit marks it as generated (.gitattributes: linguist-generated), so no check runs on it.`
            : `${file} has incomplete migration coverage. The accepted scope must keep its adopted rule enabled.`
        );
      }
      const parsed: unknown = await Bun.file(path.join(root, file)).json();
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        throw new Error(
          `${file} must be a JSON object for reliable occurrence identity.`
        );
      }
    })
  );
};

export const scanCleanup = async (
  input: {
    readonly revision: string;
    readonly tree: string;
    readonly entries: readonly Entry[];
  },
  options: {
    readonly cwd: string;
    readonly destination: string;
    readonly at: string;
    readonly execute: boolean;
    readonly simulated: boolean;
  },
  policy: CleanupPolicy,
  deps: CommandDeps
): Promise<CleanupScan> => {
  await mkdir(options.destination, { recursive: true });
  // The copy is no repository, so the marks come from the commit itself.
  const [, generated] = await Promise.all([
    materialize(options.cwd, input.entries, options.destination),
    generatedAt(options.cwd, input.revision, input.entries),
  ]);
  const prepared = await prepare(
    { at: options.at, cwd: options.destination, paths: [], strict: true },
    deps,
    false,
    undefined,
    undefined,
    { marked: generated }
  );
  if (!prepared.ok) {
    throw new Error(prepared.error);
  }
  const { adapters } = prepared.value;
  if (unlistedProject(prepared.value.config, adapters)) {
    throw new Error(
      "An immutable cleanup scan cannot establish compiler project inputs. Check the project in a prepared checkout."
    );
  }
  const plan = {
    ...prepared.value.plan,
    ...(prepared.value.plan.evaluation === undefined
      ? {}
      : {
          evaluation: {
            ...prepared.value.plan.evaluation,
            simulated: options.simulated,
          },
        }),
  };
  const descriptor = adapters.find(
    ({ descriptor: item }) => item.ruleDigests?.[policy.rule] !== undefined
  )?.descriptor;
  if (
    descriptor?.ruleDigests?.[policy.rule] !== policy.ruleSha256 ||
    descriptor.ruleIdentities?.[policy.rule] !== "single-json-document"
  ) {
    throw new Error(
      "The migration rule digest is unknown or differs from this build. Review an explicit rule update before comparing."
    );
  }
  const required = plan.batches.filter(
    (batch) => batch.rules?.includes(policy.rule) === true
  );
  if (
    required.some(({ versionRange }) => !/^\d+\.\d+\.\d+$/u.test(versionRange))
  ) {
    throw new Error(
      "Pin the migration rule's engine to an exact version before comparing immutable scans."
    );
  }
  await validateScope(
    options.destination,
    input.entries,
    policy,
    descriptor,
    plan,
    generated
  );
  const result = options.execute
    ? await runPlan(plan, adapters, { mode: "check" })
    : undefined;
  return {
    commit: input.revision,
    configFile: prepared.value.root.configFile,
    plan,
    ...(result === undefined ? {} : { result }),
    tree: input.tree,
  };
};
