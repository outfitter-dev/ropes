export interface SourceFile {
  path: string;
  content: string;
}

export interface Finding {
  rule: string;
  path: string;
  line: number;
  column: number;
  message: string;
}

export interface Inspection {
  findings: Finding[];
  inspected: string[];
  errors: { path: string; message: string }[];
}
