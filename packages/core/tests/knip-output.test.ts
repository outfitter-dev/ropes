import { expect, test } from "bun:test";

import { knipAdapter } from "../src/adapters/knip/adapter.ts";
import { parseKnipOutput } from "../src/adapters/knip/output.ts";

test("parseKnipOutput handles clean reports, findings, and malformed output", () => {
  expect(parseKnipOutput('{"issues":[]}', "knip")).toEqual({
    findings: [],
    ok: true,
  });
  const badJson = parseKnipOutput("not json", "knip");
  expect(badJson.ok).toBe(false);
  const badSchema = parseKnipOutput('{"wrong":true}', "knip");
  expect(badSchema.ok).toBe(false);
  const empty = parseKnipOutput("   ", "knip");
  expect(empty.ok).toBe(false);
  const nestedDups = parseKnipOutput(
    JSON.stringify({
      issues: [
        {
          duplicates: [
            [
              { col: 14, line: 3, name: "value" },
              { col: 14, line: 4, name: "alias" },
            ],
          ],
          file: "src/dup.ts",
          nsExports: [{ col: 1, line: 10, name: "NsVal" }],
          nsTypes: [{ col: 1, line: 12, name: "NsType" }],
        },
      ],
    }),
    "knip"
  );
  expect(nestedDups.ok).toBe(true);
  if (nestedDups.ok) {
    expect(nestedDups.findings.map((f) => [f.rule, f.message])).toEqual([
      ["unused-ns-export", "Unused namespace export: NsVal"],
      ["unused-ns-type", "Unused namespace type: NsType"],
      ["duplicate-export", "Duplicate export: value, alias"],
    ]);
  }
});

test("knipAdapter returns incomplete (exit 2) when binary is missing", async () => {
  const adapter = knipAdapter({ command: "knip-missing-binary-xyz" });
  expect(adapter.descriptor.unit).toBe("workspace");
  expect(adapter.descriptor.diffScope).toBe("program");
  expect(adapter.descriptor.writes).toBe(false);
  const probe = await adapter.probe();
  expect(probe.available).toBe(false);
  const outcomes = await adapter.check({
    migrate: false,
    package: ".",
    paths: ["src/index.ts"],
    root: process.cwd(),
  });
  expect(outcomes).toHaveLength(1);
  expect(outcomes[0]?.status).toBe("incomplete");
});
