import { z } from "zod";

import type { RiggingSettings } from "../../contracts/rigging.ts";
import type {
  Adapter,
  AdapterDescriptor,
  FileOutcome,
  ProbeResult,
  StepInput,
} from "../adapter.ts";
import { allIncomplete } from "../batch.ts";
import { ADVISORY_ONLY, applyRiggingPolicy } from "./acknowledgments.ts";
import { defaultLoader, findInstalledPackage, PACKAGE_NAME } from "./loader.ts";
import type { LoadOutcome, RiggingInspectFiles } from "./loader.ts";

const ID = "rigging";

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

export interface RiggingAdapterOptions {
  /** Optional injected inspector (used by offline unit tests). */
  readonly loader?: (root: string) => Promise<RiggingInspectFiles | null>;
  /** Configured `[rigging]` settings (acknowledgments, threshold, escalation). */
  readonly settings?: RiggingSettings | undefined;
}

/**
 * One-way core adapter for Rigging's deterministic checks. Runs only on the
 * explicit plan-selected files (never triggering a second repository walk),
 * keeps Tier 3 audit briefs in `@ropes/rigging`, applies reviewed
 * `[[rigging.acknowledgments]]` (flagging stale entries), and supports opt-in
 * `escalate_unacknowledged = true` while preserving advisory-only defaults.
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
      "ropes.toml",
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
      const inspectOptions =
        options.settings?.clustering_threshold === undefined
          ? undefined
          : { clusteringThreshold: options.settings.clustering_threshold };
      rawReport = await loaded.inspect(input.root, input.paths, inspectOptions);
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
    const byPath = await applyRiggingPolicy(
      input.root,
      report.findings,
      input.paths,
      options.settings,
      input.partialScope === true
    );
    const errorByPath = new Map<string, string[]>();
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
