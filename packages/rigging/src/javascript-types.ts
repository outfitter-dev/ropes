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

export interface JavaScriptRuleEvidence {
  id: string;
  source: EvidenceLocation;
  registration: EvidenceLocation;
  configuration?: EvidenceLocation | undefined;
  diagnostics: EvidenceLocation[];
  diagnosticStatus: "present" | "missing" | "unknown";
  examples: ExampleEvidence[];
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
