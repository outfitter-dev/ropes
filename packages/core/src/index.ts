import manifest from "../package.json" with { type: "json" };
import { adaptersFor, createCodemodEngine } from "./adapters/registry.ts";
import { runCheck } from "./commands/check.ts";
import { runCleanup } from "./commands/cleanup.ts";
import { runCodemod } from "./commands/codemod.ts";
import type { FixRequest, ReadRequest } from "./commands/command.ts";
import { runCompare } from "./commands/compare.ts";
import { runDoctor } from "./commands/doctor.ts";
import type { DoctorRequest } from "./commands/doctor.ts";
import { runExplainRule } from "./commands/explain-rule.ts";
import type { RuleRequest } from "./commands/explain-rule.ts";
import { runExplain } from "./commands/explain.ts";
import { runFix } from "./commands/fix.ts";
import { runInspect } from "./commands/inspect.ts";
import type { InspectRequest } from "./commands/inspect.ts";
import { manualMigration } from "./commands/migrate.ts";
import { runPolicyImpact } from "./commands/policy-impact.ts";
import type { PolicyImpactRequest } from "./commands/policy-impact.ts";
import { capturePolicy } from "./commands/policy-preview.ts";
import type { PresetRequest } from "./commands/preset-operation.ts";
import { runRopesPreset } from "./commands/preset.ts";
import { runRopesInit } from "./commands/ropes-init.ts";
import type { InitRequest } from "./commands/ropes-init.ts";
import { adoptRules } from "./commands/rules-adopt.ts";
import type { RulesAdoptRequest } from "./commands/rules-adopt.ts";
import { recordBaseline } from "./commands/rules-baseline.ts";
import type { RulesBaselineRequest } from "./commands/rules-baseline.ts";
import { listRules } from "./commands/rules.ts";
import { runTrace } from "./commands/trace.ts";
import type { CleanupRequest } from "./contracts/cleanup.ts";
import type { CodemodRequest } from "./contracts/codemod.ts";

export { inventory, inventoryExitCode } from "./commands/inventory.ts";
export { InventoryReportSchema } from "./contracts/inventory.ts";
export type { InventoryReport } from "./contracts/inventory.ts";
export { tracePackageScript } from "./commands/script-trace.ts";
export type { ScriptStep } from "./commands/script-trace.ts";
export type { FixRequest, Operation, ReadRequest } from "./commands/command.ts";
export type { RuleRequest } from "./commands/explain-rule.ts";
export type { RuleExplanation } from "./contracts/rule-explanation.ts";
export type { RulesListing } from "./commands/rules.ts";
export type { RulesAdoptRequest } from "./commands/rules-adopt.ts";
export type { RulesBaselineRequest } from "./commands/rules-baseline.ts";
export type {
  RulesReport,
  RulesAdoptReport,
} from "./contracts/rules-report.ts";
export type { Explanation } from "./commands/explain.ts";
export type { InitRequest } from "./commands/ropes-init.ts";
export type { MigrationPreview } from "./commands/migrate.ts";
export type { DoctorRequest } from "./commands/doctor.ts";
export type { InspectRequest, InspectResult } from "./commands/inspect.ts";
export { InspectReportSchema } from "./contracts/inspect.ts";
export type {
  InspectFilter,
  InspectReport,
  RunListEntry,
  StoredRunRecord,
} from "./contracts/inspect.ts";
export {
  listRunReports,
  loadRunReport,
  resolveRunsDir,
  runIdOf,
  saveRunReport,
} from "./commands/run-store.ts";
export type { RunStoreOptions, SaveRunOutcome } from "./commands/run-store.ts";
export type { DoctorReport } from "./contracts/doctor.ts";
export type { FixReport } from "./contracts/fix.ts";
export {
  parseCleanup,
  parseFinding,
  parsePlan,
  parseResult,
  parseSummary,
} from "./contracts/parse.ts";
export type { Plan } from "./contracts/plan.ts";
export {
  CheckSummarySchema,
  SUMMARY_SCHEMA_VERSION,
  summarizeResult,
} from "./contracts/summary.ts";
export type { CheckSummary } from "./contracts/summary.ts";
export {
  decodePlan,
  decodeResult,
  encodePlan,
  encodeResult,
  WirePlanSchema,
  WireResultSchema,
} from "./contracts/wire.ts";
export type { WirePlan, WireResult } from "./contracts/wire.ts";
export type {
  PolicyPreview,
  PolicySnapshot,
} from "./contracts/policy-preview.ts";
export { previewPolicy } from "./commands/policy-preview.ts";
export { EXIT_CODE, exitCodeOf } from "./contracts/result.ts";
export type { ExitCode, Result } from "./contracts/result.ts";
export type { CheckTrace } from "./contracts/trace.ts";
export { diagnoseRepairs } from "./commands/repair-diagnosis.ts";
export type {
  RepairDiagnosis,
  RepairStepDiagnosis,
  RepairStepEvidence,
  RepairToolDiagnosis,
} from "./commands/repair-diagnosis.ts";
export { readRepairs, saveRepair } from "./commands/repairs.ts";
export { resolveLocalCli } from "./commands/local-cli.ts";
export type { LocalCliRequest } from "./commands/local-cli.ts";
export type {
  RepairInput,
  RepairPathProbe,
  RepairRecord,
} from "./contracts/repair.ts";

export type { PresetRequest } from "./commands/preset-operation.ts";
export type { PresetResponse } from "./contracts/preset.ts";

const deps = { adapters: adaptersFor };

export const preset = (request: PresetRequest) => runRopesPreset(request, deps);
export const explainRule = (request: RuleRequest) =>
  runExplainRule(request, deps);
export const doctor = (request: DoctorRequest) => runDoctor(request, deps);
export const check = (request: ReadRequest) => runCheck(request, deps);
export const compare = (request: ReadRequest) => runCompare(request, deps);
export { compareExitCode } from "./commands/compare-verdict.ts";
export type { CompareReport } from "./contracts/compare.ts";
export const explain = (request: ReadRequest, probeTools = false) =>
  runExplain(request, deps, probeTools);
export const fix = (request: FixRequest) => runFix(request, deps);
export const inspect = (request: InspectRequest) => runInspect(request);
export const init = (request: InitRequest) => runRopesInit(request, deps);
export const previewMigration = (_cwd: string) =>
  Promise.resolve(manualMigration());
export const rules = (request: ReadRequest) => listRules(request, deps);
export const rulesAdopt = (request: RulesAdoptRequest) =>
  adoptRules(request, deps);
export const rulesBaseline = (request: RulesBaselineRequest) =>
  recordBaseline(request, deps);
export const trace = (request: ReadRequest) => runTrace(request, deps);

export type { CleanupRequest, CleanupReport } from "./contracts/cleanup.ts";
export {
  CODEMOD_SCHEMA_VERSION,
  codemodExitOutcome,
  CodemodModeSchema,
  CodemodReportSchema,
} from "./contracts/codemod.ts";
export type {
  CodemodEngine,
  CodemodMode,
  CodemodOccurrence,
  CodemodReport,
  CodemodRequest,
} from "./contracts/codemod.ts";
export const codemod = (request: CodemodRequest) =>
  runCodemod(request, createCodemodEngine());
export const compareMigration = (request: CleanupRequest, execute = true) =>
  runCleanup(request, deps, execute);
export const snapshotPolicy = (request: ReadRequest) =>
  capturePolicy(request, deps, `${manifest.name}@${manifest.version}`);

export { listRopesSchemas, ropesSchema } from "./commands/schema.ts";

export { prepareRuntime, STANDALONE } from "./runtime.ts";

export type { PolicyImpactRequest } from "./commands/policy-impact.ts";
export { PolicyImpactSchema } from "./contracts/policy-impact.ts";
export type { PolicyImpact } from "./contracts/policy-impact.ts";
export const impactPolicy = (request: PolicyImpactRequest) =>
  runPolicyImpact(request, deps);
