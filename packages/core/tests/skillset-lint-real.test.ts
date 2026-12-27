import { expect, test } from "bun:test";
import { realpath } from "node:fs/promises";
import path from "node:path";

import { semver } from "bun";
import { z } from "zod";

import { whichLocal } from "../src/adapters/local.ts";
import { SUPPORTED_RANGE } from "../src/adapters/skillset-lint/adapter.ts";
import {
  ALPHA,
  BETA,
  withWorkspace,
  WORKSPACE,
} from "./skillset-lint-fixture.ts";

/** An executable to test against in place of the installed one. */
const command =
  Bun.env.ROPES_TEST_SKILLSET ??
  whichLocal("skillset", path.resolve(import.meta.dir, "../../.."));

const versionOf = (binary: string): string =>
  Bun.spawnSync([binary, "--version"]).stdout.toString().trim();

const found = command === null ? "" : versionOf(command);
const skipped = semver.satisfies(found, SUPPORTED_RANGE)
  ? undefined
  : `skipped: skillset ${found || "is not installed"}, and lint needs ${SUPPORTED_RANGE}`;

const ReportSchema = z.object({
  data: z.object({
    findings: z.array(
      z.object({
        range: z
          .object({ line: z.number().optional(), path: z.string() })
          .optional(),
        ruleId: z.string(),
        severity: z.string(),
      })
    ),
    unrecognized: z.array(
      z.object({
        code: z.string(),
        line: z.number().optional(),
        path: z.string().optional(),
        severity: z.string(),
      })
    ),
  }),
});

/** What the tool reports on its own, written as the fixture writes findings. */
const alone = async (binary: string, root: string) => {
  const child = Bun.spawn(
    [binary, "check", "--only", "lint", "--json", "--root", root],
    { cwd: root, stderr: "ignore", stdout: "pipe" }
  );
  const [text, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  const { findings, unrecognized } = ReportSchema.parse(JSON.parse(text)).data;
  const rows = [
    ...findings.map(({ range, ruleId, severity }) => ({
      at: range,
      rule: ruleId,
      severity,
    })),
    ...unrecognized.map(({ code: rule, line, path: file, severity }) => ({
      at: { line, path: file },
      rule,
      severity,
    })),
  ];
  return {
    code,
    findings: rows.map(
      ({ at, rule, severity }) =>
        `${at?.path ?? "skillset.yaml"}:${at?.line ?? 1} ${severity} ${rule} ${severity === "warning" ? "advisory" : "blocking"}`
    ),
  };
};

const fileOf = (row: string) => row.slice(0, row.indexOf(":"));
/** The rows of each file, in the order they were reported. */
const byFile = (rows: readonly string[]) => Object.groupBy(rows, fileOf);

const CHAINED = "\n!`a; b`\n";
const POLICY = {
  "skillset.lint.yaml": "version: 1\nrules: { eval/skill-coverage: warning }\n",
};
const cases = [
  { code: 0, count: 0, files: {}, name: "clean" },
  { code: 0, count: 2, files: POLICY, name: "warning" },
  {
    code: 1,
    count: 3,
    files: { ...POLICY, [BETA]: `${WORKSPACE[BETA]}${CHAINED}` },
    name: "blocked",
  },
  {
    code: 2,
    count: 1,
    files: {
      [ALPHA]: `${WORKSPACE[ALPHA]}\n{{> shared:missing.md}}\n`,
      [BETA]: `${WORKSPACE[BETA]}${CHAINED}`,
    },
    name: "incomplete",
  },
];

for (const { code, count, files, name } of cases) {
  const body = async () => {
    const real = await realpath(command ?? "");
    await withWorkspace(
      { ...WORKSPACE, ...files },
      { real, stdout: "" },
      async ({ root, run }) => {
        const [native, ropes] = [await alone(real, root), await run()];
        expect([native.code, ropes.code]).toEqual([code, code]);
        expect(native.findings.length).toBeGreaterThanOrEqual(count);
        expect(byFile(ropes.findings)).toEqual(byFile(native.findings));
      }
    );
  };
  const title = `the real tool and Ropes agree on a ${name} workspace`;
  if (skipped === undefined) {
    test(title, body, 60_000);
  } else {
    test.skip(`${title} (${skipped})`, body);
  }
}
