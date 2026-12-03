import { location, parseSource } from "./javascript-ast.ts";
import { diagnosticEvidence } from "./javascript-diagnostic.ts";
import { harnessExamples } from "./javascript-harness.ts";
import { declaredMessages } from "./javascript-message-keys.ts";
import { pluginRules } from "./javascript-plugins.ts";
import { ruleTesterEvidence } from "./javascript-rule-tester.ts";
import type { JavaScriptInspection } from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

const caseKinds: ("valid" | "invalid")[] = ["valid", "invalid"];

/** Static declaration evidence for public oxlint plugins and consumer harnesses. */
export const inspectJavaScript = (
  files: SourceFile[]
): JavaScriptInspection => {
  const result: JavaScriptInspection = {
    errors: [],
    findings: [],
    inspected: [],
    rules: [],
  };
  for (const rule of pluginRules(files)) {
    const source = parseSource(rule.file);
    const origin = location(rule.file, source);
    const diagnostic = diagnosticEvidence(rule);
    const { diagnostics } = diagnostic;
    const examples = harnessExamples(files, rule);
    const ruleTester = ruleTesterEvidence(files, rule);
    const limitations = [
      "Only listed literal expected message IDs are compared with declared keys. Expected text, interpolation, data, fixes, suggestions and runtime diagnostics remain unverified.",
      "Declarations are inspected without executing the plugin, matcher, or consumer tests.",
      "Consumer harness passing examples are suite-level declarations. RuleTester cases bind directly to the imported rule.",
    ];
    if (rule.configuration !== undefined) {
      limitations.push(
        "The local plugin configuration is a declaration. Effective enablement, inheritance and file matching have not been established."
      );
    }
    result.inspected.push(rule.file.path);
    result.rules.push({
      configuration: rule.configuration,
      declaredMessages: declaredMessages(rule),
      diagnosticStatus: diagnostic.status,
      diagnostics,
      examples,
      id: rule.id,
      limitations,
      registration: rule.registration,
      ruleTester,
      source: origin,
    });
    if (ruleTester.length === 0) {
      limitations.push(
        "No supported RuleTester declaration was discovered for this rule."
      );
    }
    for (const suite of ruleTester) {
      for (const expectation of suite.messageIds.filter(
        (item) => item.status === "missing"
      )) {
        result.findings.push({
          ...expectation.location,
          message: `Rule ${rule.id} expects undeclared message ID ${JSON.stringify(expectation.id)}.`,
          rule: "rigging/javascript-message-id",
        });
      }
      for (const key of caseKinds) {
        if (suite[key].status === "unknown") {
          limitations.push(
            `The ${key} RuleTester cases at ${suite.location.path}:${suite.location.line} are outside the supported literal shape.`
          );
        }
        if (suite[key].status === "missing") {
          result.findings.push({
            ...suite.location,
            message: `Rule ${rule.id} has no declared ${key} RuleTester cases.`,
            rule: "rigging/javascript-example",
          });
        }
      }
    }
    if (diagnostic.status === "missing") {
      const message = `Rule ${rule.id} has no discoverable literal diagnostic in its exported create method.`;
      if (
        !result.findings.some(
          (finding) =>
            finding.path === origin.path && finding.message === message
        )
      ) {
        result.findings.push({
          ...origin,
          message,
          rule: "rigging/javascript-message",
        });
      }
    }
    if (diagnostic.status === "unknown") {
      limitations.push(
        "The diagnostic is outside the supported literal context.report message shape."
      );
    }
    for (const example of examples.filter((item) => !item.present)) {
      result.findings.push({
        ...example.location,
        message: `Rule ${rule.id} declares a ${example.kind} example whose source is missing: ${example.fixture}.`,
        rule: "rigging/javascript-example",
      });
    }
    if (!examples.some((item) => item.kind === "suite")) {
      limitations.push(
        "No supported passing suite invocation and source copy were discovered."
      );
    }
    if (!examples.some((item) => item.kind === "rule")) {
      limitations.push(
        "No supported per-rule failing invocation and diagnostic assertion were discovered."
      );
    }
  }
  result.inspected = [...new Set(result.inspected)].toSorted();
  return result;
};
