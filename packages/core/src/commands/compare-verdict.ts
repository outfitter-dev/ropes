import type { CompareReport, CompareVerdict } from "../contracts/compare.ts";
import { EXIT_CODE } from "../contracts/result.ts";
import type { ExitCode } from "../contracts/result.ts";

type Parts = Pick<CompareReport, "compared" | "findings" | "rules">;

/**
 * Incomplete wins, then anything the old side has and Ropes lacks, then
 * anything Ropes adds. A rule set up differently explains the findings, and
 * is no difference of its own: only rules that could not be compared count.
 */
export const verdictOf = (
  { compared, findings, rules }: Parts,
  adoption?: CompareReport["adoption"]
): CompareVerdict => {
  if (adoption?.some(({ status }) => status === "unconfirmed") === true) {
    return "incomplete";
  }
  if (compared.length + findings.length + rules.length === 0) {
    return "nothing-compared";
  }
  if (
    [...compared, ...findings, ...rules].some(
      ({ status }) => status === "incomplete"
    )
  ) {
    return "incomplete";
  }
  if (
    adoption?.some(({ status }) => status === "gap") === true ||
    compared.some(({ toolOnly }) => toolOnly.length > 0) ||
    findings.some(({ status }) => status === "differs")
  ) {
    return "not-ready";
  }
  return compared.some(({ ropesOnly }) => ropesOnly.length > 0) ||
    findings.some(({ status }) => status === "additions")
    ? "ready-with-additions"
    : "ready";
};

/** Exit 0 for a ready verdict, 1 for not ready, 2 for incomplete. */
export const compareExitCode = ({
  adoption,
  verdict,
}: CompareReport): ExitCode => {
  if (
    verdict === "incomplete" ||
    adoption?.some(({ status }) => status === "unconfirmed") === true
  ) {
    return EXIT_CODE.incomplete;
  }
  return verdict === "not-ready" ||
    adoption?.some(({ status }) => status === "gap") === true
    ? EXIT_CODE.findings
    : EXIT_CODE.clean;
};
