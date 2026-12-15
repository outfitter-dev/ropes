import type { RepairInput, Result } from "../src/index.ts";

export const inputFor = (result: Result): RepairInput => ({
  convention: {
    authored: {
      failing: "private import",
      passing: "public import",
      rationale: "Use the public entry point.",
    },
    file: "rules/private-import.yml",
    hash: "rule-version",
    rule: "local/private-import",
  },
  edit: { baseFiles: {}, baseRevision: "fixture", patch: "" },
  event: { host: "claude-code", id: "event", session: "session" },
  original: result,
  policy: { file: "ropes.toml", hash: "policy-version" },
  repository: "fixture",
  result,
  tools: [],
});
