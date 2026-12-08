import path from "node:path";

import type { Finding } from "../../contracts/finding.ts";
import type { TerminologySettings } from "../../contracts/terminology.ts";
import type { Adapter, FileOutcome, StepInput } from "../adapter.ts";
import { compileRule, resolveInsideRoot } from "./allowances.ts";
import type { CompiledRule } from "./allowances.ts";

const ID = "terminology";

const isBinary = (bytes: Uint8Array): boolean => {
  const sample = Math.min(bytes.length, 8192);
  for (let index = 0; index < sample; index += 1) {
    if (bytes[index] === 0) {
      return true;
    }
  }
  return false;
};

const decoder = new TextDecoder("utf-8", { fatal: false });

const POLICY_FILES = new Set(["rope.toml", "ropes.toml"]);
const TOML_SECTION =
  /^\s*\[(?:\[)?\s*(?<section>[^\]]+?)\s*(?:\])?\]\s*(?:#.*)?$/u;

const missingTargetFindings = async (
  root: string,
  originFile: string,
  reportPath: string,
  rule: CompiledRule
): Promise<Finding[]> => {
  const targets = rule.allowOrigins.get(originFile) ?? [];
  if (targets.length === 0) {
    return [];
  }
  const checks = await Promise.all(
    targets.map(async (target) => {
      const located = await resolveInsideRoot(root, target);
      const exists = located.ok ? await Bun.file(located.full).exists() : false;
      return { exists, target };
    })
  );
  const originSuffix =
    originFile === reportPath ? "" : ` (declared in "${originFile}")`;
  return checks
    .filter((entry) => !entry.exists)
    .map((entry) => ({
      fixable: false,
      message: `Stale terminology allowance for "${rule.label}"${originSuffix}: allowed file "${entry.target}" does not exist.`,
      path: reportPath,
      range: { start: { column: 1, line: 1 } },
      rule: "stale-allowance",
      severity: "error",
      source: ID,
    }));
};

const inspectFileAgainstRule = (
  file: string,
  lines: readonly string[] | null,
  rule: CompiledRule
): Finding[] => {
  if (rule.allowFiles.has(file)) {
    return [];
  }
  const findings: Finding[] = [];
  const hint =
    rule.replacement === undefined ? "" : ` Use "${rule.replacement}" instead.`;
  if (rule.matchPaths && rule.matcher.test(file)) {
    findings.push({
      fixable: false,
      message: `Retired terminology "${rule.label}" in tracked path.${hint}`,
      path: file,
      range: { start: { column: 1, line: 1 } },
      rule: `${rule.id}/path`,
      severity: "error",
      source: ID,
    });
  }
  const remaining = [...(rule.allowancesByFile.get(file) ?? [])];
  const isPolicyFile = POLICY_FILES.has(file);
  let inTerminologySection = false;
  if (lines !== null) {
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      if (isPolicyFile) {
        const header = TOML_SECTION.exec(line);
        if (header !== null) {
          const section = header.groups?.section?.trim() ?? "";
          inTerminologySection =
            section === "terminology" || section.startsWith("terminology.");
          continue;
        }
        if (inTerminologySection) {
          continue;
        }
      }
      const match = rule.matcher.exec(line);
      if (match === null) {
        continue;
      }
      const allowedIndex = remaining.indexOf(line);
      if (allowedIndex !== -1) {
        remaining.splice(allowedIndex, 1);
        continue;
      }
      findings.push({
        fixable: false,
        message: `Retired terminology "${rule.label}" found.${hint}`,
        path: file,
        range: { start: { column: match.index + 1, line: index + 1 } },
        rule: rule.id,
        severity: "error",
        source: ID,
      });
    }
  }
  for (const stale of remaining) {
    findings.push({
      fixable: false,
      message: `Stale terminology allowance for "${rule.label}": remove unused historical line "${stale}".`,
      path: file,
      range: { start: { column: 1, line: 1 } },
      rule: "stale-allowance",
      severity: "error",
      source: ID,
    });
  }
  return findings;
};

const incompleteAll = (
  paths: readonly string[],
  reason: string
): FileOutcome[] =>
  paths.map((file) => ({
    findings: [],
    path: file,
    reason,
    status: "incomplete",
  }));

/**
 * Core text adapter driven by `[terminology]` in `ropes.toml`.
 * Checks tracked paths and UTF-8 text contents across every planned format
 * (including Markdown, TOML, JSON, YAML, and TypeScript) and flags stale allowances.
 */
export const terminologyAdapter = (settings?: TerminologySettings): Adapter => {
  const check = async (input: StepInput): Promise<readonly FileOutcome[]> => {
    if (settings === undefined) {
      return incompleteAll(input.paths, "terminology settings are unavailable");
    }
    const compiled = await Promise.all(
      settings.rules.map((rule, index) => compileRule(input.root, rule, index))
    );
    const failed = compiled.find((item) => !item.ok);
    if (failed !== undefined && !failed.ok) {
      return incompleteAll(input.paths, failed.error);
    }
    const rules = compiled
      .filter(
        (item): item is { readonly ok: true; readonly rule: CompiledRule } =>
          item.ok
      )
      .map((item) => item.rule);
    const excluded = new Set(
      (settings.exclude_files ?? []).map((entry) =>
        entry.replaceAll("\\", "/").replace(/^\.\//u, "")
      )
    );
    const plannedSet = new Set(input.paths);
    const [anchorPath] = input.paths;
    const unlistedOrigins = new Set<string>();
    for (const rule of rules) {
      for (const origin of rule.allowOrigins.keys()) {
        if (!plannedSet.has(origin)) {
          unlistedOrigins.add(origin);
        }
      }
    }
    let unlistedMissing: Finding[] = [];
    if (anchorPath !== undefined && unlistedOrigins.size > 0) {
      const lists = await Promise.all(
        [...unlistedOrigins].flatMap((origin) =>
          rules.map((rule) =>
            missingTargetFindings(input.root, origin, anchorPath, rule)
          )
        )
      );
      unlistedMissing = lists.flat();
    }
    const results = await Promise.all(
      input.paths.map(async (file, index): Promise<FileOutcome> => {
        try {
          let contentFindings: Finding[] = [];
          if (!excluded.has(file)) {
            const bytes = await Bun.file(path.join(input.root, file)).bytes();
            const lines = isBinary(bytes)
              ? null
              : decoder.decode(bytes).replaceAll("\r\n", "\n").split("\n");
            contentFindings = rules.flatMap((rule) =>
              inspectFileAgainstRule(file, lines, rule)
            );
          }
          const missingLists = await Promise.all(
            rules.map((rule) =>
              missingTargetFindings(input.root, file, file, rule)
            )
          );
          const extra = index === 0 ? unlistedMissing : [];
          const findings = [
            ...contentFindings,
            ...missingLists.flat(),
            ...extra,
          ];
          return {
            findings,
            path: file,
            status: findings.length === 0 ? "passed" : "findings",
          };
        } catch (error) {
          return {
            findings: [],
            path: file,
            reason: error instanceof Error ? error.message : String(error),
            status: "incomplete",
          };
        }
      })
    );
    return results;
  };

  return {
    check,
    descriptor: {
      contributesDefaultScope: true,
      diffScope: "program",
      enabledBy: "terminology.enabled",
      extensions: ["*"],
      id: ID,
      optIn: true,
      platforms: ["darwin", "linux", "win32"],
      tool: "rope",
      unit: "workspace",
      versionRange: "*",
      writes: false,
    },
    fix: check,
    probe: () => Promise.resolve({ available: true }),
  };
};
