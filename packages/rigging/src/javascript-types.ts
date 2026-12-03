import type { Finding, SourceFile } from "./types.ts";

export interface EvidenceLocation {
  path: string;
  line: number;
  column: number;
}

export interface ExampleEvidence {
  kind: "suite" | "rule";
  fixture: string;
  location: EvidenceLocation;
  present: boolean;
}

export interface RuleTesterCases {
  status: "present" | "missing" | "unknown";
  cases: EvidenceLocation[];
}

export interface DeclaredMessages {
  status: "known" | "unknown";
  keys: { id: string; location: EvidenceLocation }[];
}

export interface ExpectedMessageId {
  id: string;
  location: EvidenceLocation;
  status: "declared" | "missing" | "unknown";
}

export interface RuleTesterEvidence {
  messageIds: ExpectedMessageId[];
  location: EvidenceLocation;
  valid: RuleTesterCases;
  invalid: RuleTesterCases;
}

export interface JavaScriptRuleEvidence {
  id: string;
  source: EvidenceLocation;
  registration: EvidenceLocation;
  configuration?: EvidenceLocation | undefined;
  declaredMessages: DeclaredMessages;
  diagnostics: EvidenceLocation[];
  diagnosticStatus: "present" | "missing" | "unknown";
  examples: ExampleEvidence[];
  ruleTester: RuleTesterEvidence[];
  limitations: string[];
}

export interface PluginRule {
  id: string;
  file: SourceFile;
  registration: EvidenceLocation;
  configuration?: EvidenceLocation | undefined;
  pluginExport?: string | undefined;
}

export interface JavaScriptInspection {
  rules: JavaScriptRuleEvidence[];
  findings: Finding[];
  inspected: string[];
  errors: { path: string; message: string }[];
}
