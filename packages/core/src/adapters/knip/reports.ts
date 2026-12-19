import type { Finding } from "../../contracts/finding.ts";
import type { ParsedKnip } from "./output.ts";
import { normalizePath, parseKnipOutput } from "./output.ts";

const HEADING = /^(?<title>[A-Za-z ]+) \((?<count>[1-9]\d*)\)$/u;
const ANNOTATION =
  /^::(?<level>error|warning|notice) file=(?<file>.+?),line=\d+,endLine=\d+,col=\d+,endColumn=\d+,title=✂️ Knip \/ (?<title>[A-Za-z ]+)::(?<message>.+)$/u;
const HINT_RULES = new Map([
  ["Configuration hints", "configuration-hint"],
  ["Tag hints", "tag-hint"],
]);

const parseAnnotation = (line: string) => {
  const groups = ANNOTATION.exec(line)?.groups;
  if (groups?.file === undefined || groups.message === undefined) {
    return null;
  }
  const { file, level, message, title } = groups;
  return { file, level, message, title };
};

const malformed: ParsedKnip = {
  message: "knip printed unexpected or incomplete annotations",
  ok: false,
};

/**
 * Knip's JSON omits hints. Its second reporter prints the original issues
 * again, then independently counted groups of configuration and tag hints.
 * Consume the levels here without forwarding workflow commands to stdout.
 */
export const parseKnipReports = (
  stdout: string,
  source: string
): ParsedKnip => {
  const [json = "", ...lines] = stdout.trim().split(/\r?\n/u);
  const report = parseKnipOutput(json, source);
  if (!report.ok) {
    return report;
  }

  const findings: Finding[] = [...report.findings];
  let group: string | undefined;
  let remaining = 0;
  for (const line of lines) {
    const heading = HEADING.exec(line)?.groups;
    if (heading && remaining === 0) {
      group = HINT_RULES.get(heading.title ?? "");
      remaining = group === undefined ? 0 : Number(heading.count);
      continue;
    }
    const match = parseAnnotation(line);
    if (!match) {
      return malformed;
    }
    const { level, file, title, message } = match;
    const rule = HINT_RULES.get(title ?? "");
    if (rule === undefined && remaining === 0) {
      continue;
    }
    if (
      rule === undefined ||
      rule !== group ||
      remaining === 0 ||
      level === "warning"
    ) {
      return malformed;
    }
    remaining -= 1;
    if (level === "error") {
      findings.push({
        fixable: false,
        message,
        path: normalizePath(file),
        range: { start: { column: 1, line: 1 } },
        rule,
        severity: "error",
        source,
      });
    }
  }
  return remaining > 0 ? malformed : { findings, ok: true };
};
