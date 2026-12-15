import { expect, test } from "bun:test";

import { parseKnipReports } from "../src/adapters/knip/reports.ts";

const json = '{"issues":[]}';
const heading = "Configuration hints (1)";
const annotation =
  "::error file=.\\path,with,commas\\knip.json,line=1,endLine=1,col=1,endColumn=1,title=✂️ Knip / Configuration hints::Remove from ignore: missing in path,with,commas/knip.json";
const tagHeading = "Tag hints (1)";
const tag =
  "::notice file=lib.ts,line=1,endLine=1,col=1,endColumn=1,title=✂️ Knip / Tag hints::Unused tag in lib.ts: keep → @lintignore";

test("Knip 6.15 reports configuration and tag hints as independent groups", () => {
  const notice = annotation.replace("error", "notice");
  const error = tag.replace("notice", "error");
  const pairs: [string, string, string[]][] = [
    [notice, tag, []],
    [annotation, tag, ["configuration-hint"]],
    [notice, error, ["tag-hint"]],
    [annotation, error, ["configuration-hint", "tag-hint"]],
  ];
  for (const [config, tagging, expected] of pairs) {
    const report = [json, heading, config, tagHeading, tagging];
    const parsed = parseKnipReports(report.join("\n"), "knip");
    expect(parsed.ok && parsed.findings.map((f) => f.rule)).toEqual(expected);
  }
  const onlyTags = parseKnipReports(
    [json, tagHeading, error].join("\n"),
    "knip"
  );
  expect(onlyTags).toMatchObject({
    findings: [
      {
        message: "Unused tag in lib.ts: keep → @lintignore",
        path: "lib.ts",
        rule: "tag-hint",
      },
    ],
    ok: true,
  });
});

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

test("issue annotations before a hint never duplicate JSON findings", () => {
  const report = [
    '{"issues":[{"file":"package.json","dependencies":["dep"],"devDependencies":["dev"]}]}',
    "Unused dependencies (1)",
    "::error file=package.json,line=1,endLine=1,col=1,endColumn=1,title=✂️ Knip / Unused dependencies::dep in package.json",
    "Unused devDependencies (1)",
    "::warning file=package.json,line=1,endLine=1,col=1,endColumn=1,title=✂️ Knip / Unused devDependencies::dev in package.json",
    heading,
    annotation,
  ];
  const parsed = parseKnipReports(report.join("\n"), "knip");
  expect(parsed.ok && parsed.findings.map((f) => f.rule)).toEqual([
    "unused-dependency",
    "unused-dev-dependency",
    "configuration-hint",
  ]);
});

test("truncated or orphaned Knip annotations cannot produce a clean run", () => {
  for (const lines of [
    [json, "not output"],
    [json, heading],
    [json, "Configuration hints (2)", annotation],
    [json, heading, annotation, annotation],
    [json, heading, tagHeading, tag],
    [json, heading, tag],
    [json, tag],
    [json, tagHeading, tag, tag],
    [json, heading, annotation, tagHeading],
    [json, annotation],
    [json, heading, annotation.replace("error", "warning")],
    [json, heading, annotation.replace("line=1", "line=abc")],
    [json, heading, annotation.replace(/hints::.+$/u, "hints::")],
  ]) {
    expect(parseKnipReports(lines.join("\n"), "knip").ok).toBe(false);
  }
});
