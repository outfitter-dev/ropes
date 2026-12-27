import { z } from "zod";

import type { Finding } from "../../contracts/finding.ts";
import type { Exit } from "../exec.ts";
import {
  findingsFrom,
  RuleFindingSchema,
  UnrecognizedSchema,
} from "./findings.ts";

const Count = z.number().int().min(0);

/** What Skillset's exit code has to be for each status it can state. */
const EXIT_CODES = { blocked: 1, incomplete: 2, passed: 0 } as const;

const EnvelopeSchema = z.object({
  command: z.literal("check"),
  data: z.unknown(),
  diagnostics: z.array(
    z.object({ message: z.string().optional(), severity: z.string() })
  ),
  exitCode: z.number(),
  ok: z.boolean(),
  schemaVersion: z.literal("skillset.cli.result@1"),
});

const ReportSchema = z.object({
  coverage: z.array(
    z.object({
      evaluated: Count.optional(),
      ruleId: z.string().min(1),
      skipped: z.array(
        z.object({ reason: z.string().min(1), unit: z.string().min(1) })
      ),
      // A state unknown here could mean that a rule did not finish.
      state: z.enum(["disabled", "incomplete", "not-applicable", "ran"]),
    })
  ),
  findings: z.array(RuleFindingSchema),
  schema: z.literal("skillset.lint.report@1"),
  // Only a run on changed files has one, and Ropes never asks for that.
  selection: z.undefined().optional(),
  status: z.enum(["blocked", "incomplete", "passed"]),
  summary: z.object({
    errors: Count,
    rulesIncomplete: Count,
    rulesRun: Count,
    warnings: Count,
  }),
  unrecognized: z.array(UnrecognizedSchema),
});
type Report = z.infer<typeof ReportSchema>;

export type LintRun =
  | { readonly ok: false; readonly reason: string }
  | {
      readonly ok: true;
      readonly findings: readonly Finding[];
      /** Set when Skillset itself says lint could not finish. */
      readonly unfinished?: string;
    };

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Where a document stops matching, as `summary.errors: Invalid input`. */
const mismatch = ({ issues }: z.ZodError): string => {
  const [first] = issues;
  return first === undefined
    ? "unknown shape"
    : `${first.path.join(".") || "document"}: ${first.message}`;
};

const hasReport = (data: unknown): boolean =>
  typeof data === "object" &&
  data !== null &&
  "schema" in data &&
  data.schema !== undefined;

/** The first way the parts of a report contradict each other, if any. */
const contradiction = (
  { coverage, status, summary }: Report,
  exitCode: number,
  findings: readonly Finding[]
): string | undefined => {
  const errors = findings.filter(({ severity }) => severity === "error").length;
  const inState = (state: string) =>
    coverage.filter((rule) => rule.state === state).length;
  const unfinished = inState("incomplete");
  const wrong: readonly (readonly [boolean, string])[] = [
    [EXIT_CODES[status] !== exitCode, `its status is ${status}`],
    [
      summary.errors !== errors ||
        summary.warnings !== findings.length - errors,
      "its counts and its findings disagree",
    ],
    [
      summary.rulesIncomplete !== unfinished ||
        summary.rulesRun !== inState("ran"),
      "its counts and its coverage disagree",
    ],
    [
      (status === "incomplete") !== unfinished > 0,
      `its status is ${status}, with ${unfinished} unfinished rules`,
    ],
    [
      status !== "incomplete" && (status === "blocked") !== errors > 0,
      `its status is ${status}, with ${errors} errors`,
    ],
    [status !== "incomplete" && summary.rulesRun === 0, "no rule ran"],
  ];
  return wrong.find(([is]) => is)?.[1];
};

/**
 * Turns one run into findings, or says why it cannot be used. The exit code,
 * the envelope, the status, the counts and the coverage must all agree.
 */
export const readReport = ({ exitCode, stderr, stdout }: Exit): LintRun => {
  const no = (reason: string): LintRun => ({
    ok: false,
    reason: `skillset exited ${exitCode}: ${reason}`,
  });
  const document = parsed(stdout);
  if (document === undefined) {
    const detail = stderr.trim().split("\n")[0] ?? "";
    return no(
      `its output is not one JSON document${detail === "" ? "" : `: ${detail}`}`
    );
  }
  const envelope = EnvelopeSchema.safeParse(document);
  if (!envelope.success) {
    return no(`its result cannot be read: ${mismatch(envelope.error)}`);
  }
  const { data, diagnostics, exitCode: stated, ok } = envelope.data;
  if (stated !== exitCode || ok !== (exitCode === 0)) {
    return no("its result states another exit code");
  }
  if (!hasReport(data)) {
    // A workspace, a policy or a rule package that could not be read. Exit 1
    // is not a finding here.
    const message = diagnostics.find(
      (item) => (item.message ?? "") !== ""
    )?.message;
    return no(message ?? "there is no lint report");
  }
  const report = ReportSchema.safeParse(data);
  if (!report.success) {
    return no(`its lint report cannot be read: ${mismatch(report.error)}`);
  }
  const { status, summary } = report.data;
  const findings = findingsFrom(report.data.findings, report.data.unrecognized);
  const wrong = contradiction(report.data, exitCode, findings);
  if (wrong !== undefined) {
    return no(wrong);
  }
  if (
    status === "passed" &&
    diagnostics.some(({ severity }) => !["info", "warning"].includes(severity))
  ) {
    return no("its status is passed, and its diagnostics say otherwise");
  }
  return {
    findings,
    ok: true,
    ...(status === "incomplete"
      ? {
          unfinished: `${summary.rulesIncomplete} Skillset lint rules could not finish`,
        }
      : {}),
  };
};
