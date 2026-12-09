import path from "node:path";

import { z } from "zod";

export const PACKAGE_NAME = "@ropes/rigging";

export type RiggingInspectFiles = (
  root: string,
  paths: readonly string[],
  options?: { readonly clusteringThreshold?: number }
) => Promise<unknown>;

export type LoadOutcome =
  | { readonly inspect: RiggingInspectFiles; readonly ok: true }
  | { readonly ok: false; readonly reason: string };

const isInspectFiles = (value: unknown): value is RiggingInspectFiles =>
  typeof value === "function";

const ExportTargetSchema = z.union([
  z.string(),
  z.object({
    bun: z.string().optional(),
    default: z.string().optional(),
    import: z.string().optional(),
  }),
]);

const PackageManifestSchema = z.object({
  exports: z
    .union([z.string(), z.record(z.string(), ExportTargetSchema)])
    .optional(),
  main: z.string().optional(),
  name: z.string().optional(),
  version: z.string().optional(),
});

interface InstalledRigging {
  readonly entry: string;
  readonly pkgDir: string;
  readonly version: string;
}

const resolveEntry = (
  pkgDir: string,
  manifest: z.infer<typeof PackageManifestSchema>
): string => {
  if (typeof manifest.exports === "string") {
    return path.resolve(pkgDir, manifest.exports);
  }
  const dot = manifest.exports?.["."];
  if (typeof dot === "string") {
    return path.resolve(pkgDir, dot);
  }
  const target = dot?.bun ?? dot?.import ?? dot?.default;
  if (typeof target === "string") {
    return path.resolve(pkgDir, target);
  }
  if (typeof manifest.main === "string") {
    return path.resolve(pkgDir, manifest.main);
  }
  return path.join(pkgDir, "src/index.ts");
};

const readInstalledManifest = async (
  pkgDir: string
): Promise<InstalledRigging | null> => {
  const manifestFile = Bun.file(path.join(pkgDir, "package.json"));
  if (!(await manifestFile.exists())) {
    return null;
  }
  try {
    const parsed = PackageManifestSchema.safeParse(
      JSON.parse(await manifestFile.text())
    );
    if (parsed.success && parsed.data.name === PACKAGE_NAME) {
      return {
        entry: resolveEntry(pkgDir, parsed.data),
        pkgDir,
        version: parsed.data.version ?? "0.0.0",
      };
    }
  } catch {
    return null;
  }
  return null;
};

/**
 * Resolves an installed `@ropes/rigging` package from `node_modules` at or
 * above `root` without importing or executing any repository code.
 */
export const findInstalledPackage = async (
  root: string
): Promise<InstalledRigging | null> => {
  const candidates: string[] = [];
  let current = path.resolve(root);
  while (true) {
    candidates.push(path.join(current, "node_modules", "@ropes", "rigging"));
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  const results = await Promise.all(
    candidates.map((pkgDir) => readInstalledManifest(pkgDir))
  );
  return results.find((entry) => entry !== null) ?? null;
};

export const defaultLoader = async (root: string): Promise<LoadOutcome> => {
  const installed = await findInstalledPackage(root);
  if (installed === null) {
    return {
      ok: false,
      reason: `${PACKAGE_NAME} is not installed in this repository. Install ${PACKAGE_NAME} to run --rigging or [rigging] checks.`,
    };
  }
  try {
    const mod: unknown = await import(installed.entry);
    if (
      typeof mod === "object" &&
      mod !== null &&
      "inspectFiles" in mod &&
      isInspectFiles(mod.inspectFiles)
    ) {
      return { inspect: mod.inspectFiles, ok: true };
    }
    return {
      ok: false,
      reason: `${PACKAGE_NAME}@${installed.version} does not export \`inspectFiles\`. Upgrade ${PACKAGE_NAME} to a compatible version.`,
    };
  } catch (error) {
    return {
      ok: false,
      reason: `Could not load ${PACKAGE_NAME}@${installed.version}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};
