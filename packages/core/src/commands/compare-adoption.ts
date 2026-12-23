import type { AdoptionGate, CompareReport } from "../contracts/compare.ts";
import type { ReadRequest } from "./command.ts";

type Evidence = Pick<
  CompareReport,
  "compared" | "findings" | "rules" | "notCompared"
>;

/**
 * A zero-file match cannot justify retiring an existing gate. A check that
 * reads several compiler projects has a row for each, and every one of them
 * must hold.
 */
const requiredGate = (name: string, report: Evidence): AdoptionGate => {
  const files = report.compared.filter(({ adapter }) => adapter === name);
  const findings = report.findings.filter(({ adapter }) => adapter === name);
  const rules = report.rules.filter(({ adapter }) => adapter === name);
  if (
    [...files, ...findings, ...rules].some(
      ({ status }) => status === "incomplete"
    )
  ) {
    return {
      name,
      reason: "Required comparison could not complete.",
      status: "unconfirmed",
    };
  }
  if (
    files.length === 0 ||
    files.some((row) => row.both + row.toolOnly.length === 0) ||
    report.notCompared.some(({ adapter }) => adapter === name)
  ) {
    return {
      name,
      reason:
        report.notCompared.find(({ adapter }) => adapter === name)?.reason ??
        "No nonempty independent file coverage was established.",
      status: "unconfirmed",
    };
  }
  if (
    files.some(({ toolOnly }) => toolOnly.length > 0) ||
    findings.some(({ status }) => status === "differs")
  ) {
    return {
      name,
      reason: "Existing coverage or findings are missing from Ropes.",
      status: "gap",
    };
  }
  return {
    name,
    reason: "Nonempty file coverage compared without losses.",
    status: "covered",
  };
};

/** Explicit gate inventory supplied by the caller, never inferred from tool presence. */
export const adoptionGates = (
  request: ReadRequest,
  report: Evidence
): readonly AdoptionGate[] | undefined => {
  if (
    request.requireAdapters === undefined &&
    request.keepGates === undefined
  ) {
    return undefined;
  }
  return [
    ...[...new Set(request.requireAdapters)].map((name) =>
      requiredGate(name, report)
    ),
    ...[...new Set(request.keepGates)].map((name): AdoptionGate => ({
      name,
      reason: "Caller retains this gate outside Ropes.",
      status: "retained",
    })),
  ];
};
