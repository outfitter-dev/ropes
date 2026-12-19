import { expect } from "bun:test";
import { rm } from "node:fs/promises";

import { check, exitCodeOf } from "../src/index.ts";
import { makeRepo, withKnip } from "./knip-fixture.ts";

const workflow = `name: Probe
on: workflow_dispatch
jobs:
  example:
    runs-on: ubuntu-latest
    steps:
      - run: npx --no-install eslint
`;
const workflowPath = ".github/workflows/probe.yml";

const fixture = async ({
  blocking = true,
  config = "knip.json",
  extra = "",
  hint = false,
  narrow = false,
  warn = false,
  yaml,
}: {
  blocking?: boolean;
  config?: string;
  extra?: string;
  hint?: boolean;
  narrow?: boolean;
  warn?: boolean;
  yaml?: string;
}) => {
  const root = await makeRepo({
    [config]: JSON.stringify({
      entry: ["index.ts"],
      ignoreDependencies: hint ? ["stale-control"] : [],
      rules: { binaries: warn ? "warn" : "error" },
      treatConfigHintsAsErrors: blocking,
    }),
    "index.ts": "export const a = 1;\n",
    "package.json": JSON.stringify({ name: "controls", private: true }),
    ...(yaml === undefined ? {} : { [yaml]: workflow }),
    "ropes.toml": `pilot = 0
${narrow ? 'include = ["index.ts"]' : ""}
[deadcode]
enabled = true
[markdown]
enabled = false
preset = false
[toml]
enabled = false
${extra}
`,
  });
  try {
    const result = await check({ cwd: root, paths: [] });
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    const { steps } = result.value;
    return {
      code: exitCodeOf(result.value),
      findings: steps.flatMap((step) => step.findings),
      notes: steps.map((step) => step.reason ?? "").join("\n"),
    };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

withKnip("workflow-only unlisted binaries block by default", async () => {
  const result = await fixture({ yaml: workflowPath });
  expect(result.code).toBe(1);
  expect(result.findings).toMatchObject([
    {
      message: "Unlisted binary: eslint",
      path: workflowPath,
      rule: "unlisted-binary",
    },
  ]);
});

withKnip(
  "a blocking configuration hint names the entry and remedy",
  async () => {
    const result = await fixture({ hint: true });
    expect(result.code).toBe(1);
    expect(result.findings).toMatchObject([
      {
        message: "Remove from ignoreDependencies: stale-control in knip.json",
        path: "knip.json",
        rule: "configuration-hint",
        severity: "error",
      },
    ]);
  }
);

withKnip("a native warning remains a single Ropes finding", async () => {
  const result = await fixture({ warn: true, yaml: workflowPath });
  expect(result.code).toBe(1);
  expect(result.findings.map((f) => f.rule)).toEqual(["unlisted-binary"]);
});

withKnip("ordinary findings and blocking hints each appear once", async () => {
  const yaml = ".github/workflows/probe.yaml";
  const result = await fixture({ config: "knip.jsonc", hint: true, yaml });
  expect(result.code).toBe(1);
  expect(result.findings.map((f) => f.path).toSorted()).toEqual([
    yaml,
    "knip.jsonc",
  ]);
});

withKnip("default configuration notices stay nonblocking", async () => {
  const result = await fixture({ blocking: false, hint: true });
  expect(result.code).toBe(0);
  expect(result.findings).toEqual([]);
});

withKnip(
  "explicitly narrow includes keep the unplanned-file note",
  async () => {
    const result = await fixture({ narrow: true, yaml: workflowPath });
    expect(result.code).toBe(0);
    expect(result.notes).toContain(workflowPath);
    expect(result.findings).toEqual([]);
  }
);

withKnip("advisory enforcement applies to blocking Knip hints", async () => {
  const result = await fixture({
    extra: '[rules.enforcement]\n"knip/configuration-hint" = "advisory"',
    hint: true,
  });
  expect(result.code).toBe(0);
  expect(result.findings.map((f) => f.rule)).toEqual(["configuration-hint"]);
});
