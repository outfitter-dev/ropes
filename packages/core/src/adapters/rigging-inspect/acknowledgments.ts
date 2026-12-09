import path from "node:path";

import type { Finding } from "../../contracts/finding.ts";
import type {
  RiggingAcknowledgment,
  RiggingSettings,
} from "../../contracts/rigging.ts";

const ID = "rigging";
export const ADVISORY_ONLY = [
  "source-text-test",
  "recurring-suppression-reason",
] as const;

const ADVISORY_SET = new Set<string>(ADVISORY_ONLY);

export interface RawRiggingFinding {
  readonly column: number;
  readonly line: number;
  readonly message: string;
  readonly path: string;
  readonly rule: string;
}

const normalizeRule = (rawRule: string): string =>
  rawRule.startsWith(`${ID}/`) ? rawRule.slice(ID.length + 1) : rawRule;

const normalizeRelPath = (file: string): string =>
  file.replaceAll("\\", "/").replace(/^\.\//u, "");

const RECURRING_REASON =
  /^Suppression reason "(?<reason>.*)" recurs \d+ times for /u;

const matchesAck = (
  ack: RiggingAcknowledgment,
  rule: string,
  finding: RawRiggingFinding
): boolean => {
  if (ack.rule !== rule || normalizeRelPath(ack.path) !== finding.path) {
    return false;
  }
  if (ack.reason === undefined) {
    return true;
  }
  if (rule === "recurring-suppression-reason") {
    const extracted = RECURRING_REASON.exec(finding.message)?.groups?.reason;
    if (extracted === undefined) {
      return false;
    }
    return extracted.toLowerCase().includes(ack.reason.toLowerCase());
  }
  return finding.message.toLowerCase().includes(ack.reason.toLowerCase());
};

const toFinding = (
  raw: RawRiggingFinding,
  escalateUnacknowledged: boolean
): Finding => {
  const rule = normalizeRule(raw.rule);
  const isAdvisoryRule = ADVISORY_SET.has(rule);
  const keepAdvisory = isAdvisoryRule && !escalateUnacknowledged;
  const message =
    isAdvisoryRule && escalateUnacknowledged
      ? `${raw.message} Record a reviewed [[rigging.acknowledgments]] entry or migrate this check.`
      : raw.message;
  return {
    ...(keepAdvisory
      ? {
          enforcement: {
            level: "advisory" as const,
            source: { kind: "default" as const },
          },
        }
      : {}),
    fixable: false,
    message,
    path: raw.path,
    range: {
      start: { column: Math.max(1, raw.column), line: Math.max(1, raw.line) },
    },
    rule,
    severity: keepAdvisory ? "warning" : "error",
    source: ID,
  };
};

/**
 * Applies reviewed `[[rigging.acknowledgments]]`, flags stale acknowledgments
 * (including deleted target files when the policy file is in scope, without
 * false-positiving cross-file clusters on narrow partial-scope runs), and
 * applies opt-in `escalate_unacknowledged`.
 */
export const applyRiggingPolicy = async (
  root: string,
  rawFindings: readonly RawRiggingFinding[],
  selectedPaths: readonly string[],
  settings: RiggingSettings | undefined,
  partialScope = false
): Promise<ReadonlyMap<string, Finding[]>> => {
  const byPath = new Map<string, Finding[]>(
    selectedPaths.map((file) => [file, []])
  );
  const acknowledgments = settings?.acknowledgments ?? [];
  const escalate = settings?.escalate_unacknowledged === true;
  const used = new Set<number>();

  for (const raw of rawFindings) {
    const bucket = byPath.get(raw.path);
    if (bucket === undefined) {
      continue;
    }
    const rule = normalizeRule(raw.rule);
    let matchedIndex = -1;
    for (let index = 0; index < acknowledgments.length; index += 1) {
      const ack = acknowledgments[index];
      if (ack !== undefined && matchesAck(ack, rule, raw)) {
        matchedIndex = index;
        break;
      }
    }
    if (matchedIndex !== -1) {
      used.add(matchedIndex);
      continue;
    }
    bucket.push(toFinding(raw, escalate));
  }

  let configPath: string | undefined;
  if (byPath.has("ropes.toml")) {
    configPath = "ropes.toml";
  } else if (byPath.has("rope.toml")) {
    configPath = "rope.toml";
  }
  const canJudgeClusterStaleness = !partialScope;
  const missingTargetAnchor = configPath ?? selectedPaths[0];

  await Promise.all(
    acknowledgments.map(async (ack, index) => {
      if (used.has(index)) {
        return;
      }
      const normalizedPath = normalizeRelPath(ack.path);
      const bucket = byPath.get(normalizedPath);
      if (bucket !== undefined) {
        if (
          ack.rule === "recurring-suppression-reason" &&
          !canJudgeClusterStaleness
        ) {
          return;
        }
        bucket.push({
          fixable: false,
          message: `Stale Rigging acknowledgment for "${ack.rule}" on "${normalizedPath}" matched no finding; remove the unused [[rigging.acknowledgments]] entry.`,
          path: normalizedPath,
          range: { start: { column: 1, line: 1 } },
          rule: "stale-acknowledgment",
          severity: "error",
          source: ID,
        });
        return;
      }
      if (missingTargetAnchor !== undefined) {
        const exists = await Bun.file(path.join(root, normalizedPath)).exists();
        if (!exists) {
          byPath.get(missingTargetAnchor)?.push({
            fixable: false,
            message: `Stale Rigging acknowledgment for "${ack.rule}" on "${normalizedPath}": target file does not exist.`,
            path: missingTargetAnchor,
            range: { start: { column: 1, line: 1 } },
            rule: "stale-acknowledgment",
            severity: "error",
            source: ID,
          });
        }
      }
    })
  );

  return byPath;
};
