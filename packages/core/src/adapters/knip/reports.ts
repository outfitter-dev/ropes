import type { Finding } from "../../contracts/finding.ts";
import type { ParsedKnip } from "./output.ts";
import { normalizePath, parseKnipOutput } from "./output.ts";

const HEADING = /^(?<title>[A-Za-z ]+) \((?<count>[1-9]\d*)\)$/u;
const ANNOTATION =
  /^::(?<level>error|warning|notice) file=(?<file>.+?),line=\d+,endLine=\d+,col=\d+,endColumn=\d+,title=✂️ Knip \/ (?<title>[A-Za-z ]+)::(?<message>.+)$/u;
const HINTS = "Configuration hints";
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
 * Knip's JSON omits configuration hints. Its second reporter prints the
 * original issues again, then a counted group of hints with error or notice
 * levels. Only use that group and never forward workflow commands to stdout.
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
  let remaining: number | undefined;
  for (const line of lines) {
    const heading = HEADING.exec(line)?.groups;
    if (heading && remaining === undefined) {
      if (heading.title === HINTS) {
        remaining = Number(heading.count);
      }
      continue;
    }
    const match = parseAnnotation(line);
    if (!match) {
      return malformed;
    }
    const { level, file, title, message } = match;
    if (title !== HINTS && remaining === undefined) {
      continue;
    }
    if (
      title !== HINTS ||
      remaining === undefined ||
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
        rule: "configuration-hint",
        severity: "error",
        source,
      });
    }
  }
  return remaining !== undefined && remaining > 0
    ? malformed
    : { findings, ok: true };
};
