import type { PreviewInput } from "../adapters/adapter.ts";
import { toRootRelative } from "../config/root.ts";
import { probeAdapter, versionProblem } from "../runner/ready.ts";
import type { Readiness } from "../runner/ready.ts";
import type { Prepared } from "./prepare.ts";
import { CopyError } from "./scratch.ts";

/** Setup can repair a missing preset. Leave compiler validation to the repaired copy. */
export const previewProjects = async ({ adapters, config, root }: Prepared) => {
  const projects = adapters.flatMap(
    (adapter) => adapter.project?.(config) ?? []
  );
  const files = new Set(projects.flatMap(({ prerequisites }) => prerequisites));
  for (const file of files) {
    const local = await toRootRelative(root.root, root.root, file);
    if (!local.ok || local.value !== file) {
      throw new CopyError(file);
    }
  }
  return { active: projects.length > 0, files };
};

/** Preview only the batches that execution's platform/version policy accepts. */
export const collectPreviewInputs = async ({
  adapters,
  plan,
  root,
}: Prepared): Promise<PreviewInput[]> => {
  const probes = new Map<string, Promise<Readiness>>();
  const snapshots = await Promise.all(
    plan.batches.map(async (batch) => {
      const adapter = adapters.find(
        ({ descriptor }) => descriptor.id === batch.adapter
      );
      if (
        batch.incomplete !== undefined ||
        adapter?.previewInputs === undefined
      ) {
        return [];
      }
      if (!probes.has(batch.adapter)) {
        probes.set(
          batch.adapter,
          probeAdapter(adapter, process.platform, root.root)
        );
      }
      const found = await probes.get(batch.adapter);
      if (
        found?.problem !== undefined ||
        versionProblem(
          batch.tool,
          found?.version,
          batch.versionRange,
          batch.tolerates
        ) !== undefined
      ) {
        return [];
      }
      try {
        return await adapter.previewInputs({
          package: batch.package,
          paths: batch.paths,
          root: root.root,
          ...(batch.rules === undefined ? {} : { rules: batch.rules }),
          ...(batch.target === undefined ? {} : { target: batch.target }),
        });
      } catch (error) {
        throw new CopyError(`inputs for ${batch.adapter} (${String(error)})`);
      }
    })
  );
  return snapshots.flat();
};
