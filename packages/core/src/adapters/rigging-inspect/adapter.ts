import path from "node:path";

import { z } from "zod";

import type { Finding } from "../../contracts/finding.ts";
import type {
  Adapter,
  AdapterDescriptor,
  FileOutcome,
  ProbeResult,
  StepInput,
} from "../adapter.ts";
import { allIncomplete } from "../batch.ts";

const ID = "rigging";
const PACKAGE_NAME = "@ropes/rigging";
const ADVISORY_ONLY = [
  "source-text-test",
  "recurring-suppression-reason",
] as const;

const ADVISORY_SET = new Set<string>(ADVISORY_ONLY);

const RiggingReportSchema = z.object({
  errors: z.array(
    z.object({
      message: z.string(),
      path: z.string(),
    })
  ),
  findings: z.array(
    z.object({
      column: z.number().int(),
      line: z.number().int(),
      message: z.string(),
      path: z.string(),
      rule: z.string().min(1),
    })
  ),
  outcome: z.enum(["clean", "findings", "incomplete"]),
});

export type RiggingReport = z.infer<typeof RiggingReportSchema>;

export type RiggingInspectFiles = (
  root: string,
  paths: readonly string[]
) => Promise<unknown>;

export type LoadOutcome =
  | { readonly inspect: RiggingInspectFiles; readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export interface RiggingAdapterOptions {
  /** Optional injected inspector (used by offline unit tests). */
  readonly loader?: (root: string) => Promise<RiggingInspectFiles | null>;
}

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
const findInstalledPackage = async (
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

const defaultLoader = async (root: string): Promise<LoadOutcome> => {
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

const normalizeRule = (rawRule: string): string =>
  rawRule.startsWith(`${ID}/`) ? rawRule.slice(ID.length + 1) : rawRule;

const toFinding = (raw: RiggingReport["findings"][number]): Finding => {
  const rule = normalizeRule(raw.rule);
  const isAdvisoryOnly = ADVISORY_SET.has(rule);
  return {
    ...(isAdvisoryOnly
      ? {
          enforcement: {
            level: "advisory" as const,
            source: { kind: "default" as const },
          },
        }
      : {}),
    fixable: false,
    message: raw.message,
    path: raw.path,
    range: {
      start: { column: Math.max(1, raw.column), line: Math.max(1, raw.line) },
    },
    rule,
    severity: isAdvisoryOnly ? "warning" : "error",
    source: ID,
  };
};

/**
 * One-way core adapter for Rigging's deterministic checks. Runs only on the
 * explicit plan-selected files (never triggering a second repository walk),
 * keeps Tier 3 audit briefs in `@ropes/rigging`, and rejects blocking config
 * for permanently advisory-only Tenet 1 and Tenet 4 cluster rules.
 */
export const riggingInspectAdapter = (
  options: RiggingAdapterOptions = {}
): Adapter => {
  const load = async (root: string): Promise<LoadOutcome> => {
    if (options.loader !== undefined) {
      const inspect = await options.loader(root);
      return inspect === null
        ? {
            ok: false,
            reason: `${PACKAGE_NAME} is not installed in this repository`,
          }
        : { inspect, ok: true };
    }
    return await defaultLoader(root);
  };
  const descriptor: AdapterDescriptor = {
    advisoryOnlyRules: ADVISORY_ONLY,
    diffScope: "program",
    enabledBy: "rigging.enabled",
    extensions: [
      ".ts",
      ".tsx",
      ".mts",
      ".cts",
      ".js",
      ".jsx",
      ".mjs",
      ".cjs",
      ".md",
      ".markdown",
      ".yml",
      ".yaml",
      ".json",
      ".toml",
      ".txt",
    ],
    id: ID,
    optIn: true,
    partialScopeNotice:
      "Rigging suppression-reason clustering ran over partial scope ({files}); cross-file clusters outside this selection were not observed.",
    platforms: ["darwin", "linux", "win32"],
    programInputs: [
      "package.json",
      "rope.toml",
      "pack.toml",
      "sgconfig.yml",
      "sgconfig.yaml",
    ],
    tool: ID,
    unit: "workspace",
    versionRange: "*",
    writes: false,
  };
  const probe = async (root?: string): Promise<ProbeResult> => {
    if (root === undefined) {
      return {
        available: false,
        reason: `${PACKAGE_NAME} requires a workspace root`,
      };
    }
    if (options.loader !== undefined) {
      const loaded = await load(root);
      return loaded.ok
        ? { available: true, version: "0.1.0" }
        : { available: false, reason: loaded.reason };
    }
    const installed = await findInstalledPackage(root);
    return installed === null
      ? {
          available: false,
          reason: `${PACKAGE_NAME} is not installed in this repository. Install ${PACKAGE_NAME} to run --rigging or [rigging] checks.`,
        }
      : { available: true, version: installed.version };
  };
  const run = async (input: StepInput): Promise<FileOutcome[]> => {
    const loaded = await load(input.root);
    if (!loaded.ok) {
      return allIncomplete(input, loaded.reason);
    }
    let rawReport: unknown;
    try {
      rawReport = await loaded.inspect(input.root, input.paths);
    } catch (error) {
      return allIncomplete(
        input,
        `${PACKAGE_NAME} failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    const parsed = RiggingReportSchema.safeParse(rawReport);
    if (!parsed.success) {
      return allIncomplete(
        input,
        `${PACKAGE_NAME} returned an invalid inspection report`
      );
    }
    const report = parsed.data;
    const byPath = new Map<string, Finding[]>(
      input.paths.map((file) => [file, []])
    );
    const errorByPath = new Map<string, string[]>();
    for (const finding of report.findings) {
      const bucket = byPath.get(finding.path);
      if (bucket !== undefined) {
        bucket.push(toFinding(finding));
      }
    }
    const workspaceErrors: string[] = [];
    for (const error of report.errors) {
      if (byPath.has(error.path)) {
        const list = errorByPath.get(error.path) ?? [];
        list.push(error.message);
        errorByPath.set(error.path, list);
      } else {
        workspaceErrors.push(`${error.path}: ${error.message}`);
      }
    }
    if (workspaceErrors.length > 0) {
      return allIncomplete(input, workspaceErrors.join("; "));
    }
    if (report.outcome === "incomplete" && errorByPath.size === 0) {
      return allIncomplete(
        input,
        `${PACKAGE_NAME} reported an incomplete inspection without per-file errors`
      );
    }
    return input.paths.map((file) => {
      const errors = errorByPath.get(file);
      if (errors !== undefined && errors.length > 0) {
        return {
          findings: byPath.get(file) ?? [],
          path: file,
          reason: errors.join("; "),
          status: "incomplete",
        };
      }
      const findings = (byPath.get(file) ?? []).toSorted(
        (a, b) => a.range.start.line - b.range.start.line
      );
      return {
        findings,
        path: file,
        status: findings.length > 0 ? "findings" : "passed",
      };
    });
  };
  return {
    check: run,
    descriptor,
    fix: run,
    probe,
  };
};
