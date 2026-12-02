import {
  inCases,
  parseYaml,
  record,
  ruleScopes,
  under,
  validateRuleDirectories,
} from "./rules-config.ts";
import type { Inspection, SourceFile } from "./types.ts";

interface RuleDefinition {
  id: string;
  file: SourceFile;
  message: unknown;
  configs: string[];
  casesDeclared: boolean;
}

const documents = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [value];

const hasCases = (value: unknown) =>
  Array.isArray(value) && value.some((entry) => typeof entry === "string");

type CaseIndex = Map<string, Map<string, Record<string, unknown>[]>>;

const inspectRule = (
  rule: RuleDefinition,
  rules: RuleDefinition[],
  cases: CaseIndex,
  result: Inspection
) => {
  const duplicate = rules.filter(
    (other) =>
      other.id === rule.id &&
      other !== rule &&
      other.configs.some((config) => rule.configs.includes(config))
  );
  if (duplicate.length > 0) {
    result.errors.push({
      message: `Duplicate rule id ${rule.id}.`,
      path: rule.file.path,
    });
    return;
  }
  const tests = [
    ...new Set(
      rule.configs.flatMap((config) => cases.get(config)?.get(rule.id) ?? [])
    ),
  ];
  const message = typeof rule.message === "string" ? rule.message.trim() : "";
  if (message === "") {
    result.findings.push({
      column: 1,
      line: 1,
      message: `Rule ${rule.id} needs a diagnostic message.`,
      path: rule.file.path,
      rule: "rigging/rule-message",
    });
  }
  for (const kind of ["valid", "invalid"]) {
    if (!tests.some((entry) => hasCases(entry[kind]))) {
      result.findings.push({
        column: 1,
        line: 1,
        message: rule.casesDeclared
          ? `Rule ${rule.id} has no discovered ${kind} example in its declared case directories.`
          : `Rule ${rule.id} has no declared ${kind} example source. Configure ast-grep testConfigs.testDir so Rigging can inspect its examples.`,
        path: rule.file.path,
        rule: `rigging/rule-${kind}-case`,
      });
    }
  }
};

export const inspectRules = (
  files: SourceFile[],
  directories?: string[]
): Inspection => {
  const result: Inspection = { errors: [], findings: [], inspected: [] };
  const scopes = ruleScopes(files, result);
  if (directories !== undefined) {
    validateRuleDirectories(scopes, directories, result);
  }
  const yaml = files.filter((file) => /\.ya?ml$/u.test(file.path));
  const rules: RuleDefinition[] = [];
  const cases = new Map<string, Map<string, Record<string, unknown>[]>>();
  for (const file of yaml) {
    const selected = scopes.filter((scope) => under(scope.rules, file.path));
    const caseScopes = scopes.filter((scope) => inCases(scope, file.path));
    if (selected.length === 0 && caseScopes.length === 0) {
      continue;
    }
    const parsed = parseYaml(file, result);
    if (parsed === undefined) {
      continue;
    }
    for (const value of documents(parsed)) {
      if (
        !record(value) ||
        typeof value.id !== "string" ||
        value.id.trim() === ""
      ) {
        result.errors.push({
          message: "Rule or cases document needs a nonempty id.",
          path: file.path,
        });
        continue;
      }
      if (selected.length > 0) {
        result.inspected.push(file.path);
        if (
          !record(value.rule) ||
          typeof value.language !== "string" ||
          value.language.trim() === ""
        ) {
          result.errors.push({
            message: "Rule definition needs a language and rule object.",
            path: file.path,
          });
          continue;
        }
        rules.push({
          casesDeclared: selected.some((scope) => scope.cases.length > 0),
          configs: [...new Set(selected.map((scope) => scope.config))],
          file,
          id: value.id,
          message: value.message,
        });
      }
      for (const scope of caseScopes) {
        const tests =
          cases.get(scope.config) ??
          new Map<string, Record<string, unknown>[]>();
        const entries = tests.get(value.id) ?? [];
        entries.push(value);
        tests.set(value.id, entries);
        cases.set(scope.config, tests);
      }
    }
  }
  for (const rule of rules) {
    inspectRule(rule, rules, cases, result);
  }
  result.inspected = [...new Set(result.inspected)].toSorted();
  return result;
};
