import { expect, test } from "bun:test";

import { parseKnipReports } from "../src/adapters/knip/reports.ts";

const json = '{"issues":[]}';
const heading = "Configuration hints (1)";
const annotation =
  "::error file=.\\path,with,commas\\knip.json,line=1,endLine=1,col=1,endColumn=1,title=✂️ Knip / Configuration hints::Remove from ignore: missing in path,with,commas/knip.json";

test("Knip hints preserve a comma in a Windows path and a colon in the remedy", () => {
  const parsed = parseKnipReports(
    [json, heading, annotation, ""].join("\r\n"),
    "knip"
  );
  expect(parsed).toMatchObject({
    findings: [
      {
        message: "Remove from ignore: missing in path,with,commas/knip.json",
        path: "path,with,commas/knip.json",
        source: "knip",
      },
    ],
    ok: true,
  });
});

test("truncated or orphaned Knip annotations cannot produce a clean run", () => {
  for (const lines of [
    [json, "not output"],
    [json, heading],
    [json, "Configuration hints (2)", annotation],
    [json, heading, annotation, annotation],
    [json, annotation],
    [json, heading, annotation.replace("error", "warning")],
    [json, heading, annotation.replace("line=1", "line=abc")],
    [json, heading, annotation.replace(/hints::.+$/u, "hints::")],
  ]) {
    expect(parseKnipReports(lines.join("\n"), "knip").ok).toBe(false);
  }
});
