import { expect, test } from "bun:test";

import { inspectJavaScript } from "../src/javascript.ts";
import { changeFile, fixtureFiles } from "./javascript-fixture.ts";

const harness = "scripts/consumer.ts";
const config = "test/consumer/lint/oxlint.json";
const rule = "packages/ui/oxlint/label.mjs";
const evidence = (files = fixtureFiles()) => inspectJavaScript(files).rules[0];
const configured = (overrides: unknown[], root = "off") =>
  changeFile(fixtureFiles(), config, () =>
    JSON.stringify({
      jsPlugins: ["@example/ui/oxlint"],
      overrides,
      rules: { "parks/icon-button-label": root },
    })
  );

test("override paths are relative to nested config and slashless patterns recurse", () => {
  const label = configured([
    { files: ["./label.tsx"], rules: { "parks/icon-button-label": "error" } },
  ]);
  expect(evidence(label)?.examples.map((item) => item.kind)).toEqual(["rule"]);
  const recursive = configured([
    { files: ["*.tsx"], rules: { "parks/icon-button-label": "error" } },
  ]);
  expect(evidence(recursive)?.examples).toHaveLength(2);
  const anchored = configured([
    {
      files: ["./lint/label.tsx"],
      rules: { "parks/icon-button-label": "error" },
    },
  ]);
  expect(evidence(anchored)?.examples).toEqual([]);
});

test("excluded override paths preserve the preceding rule setting", () => {
  const overrides = [
    {
      excludeFiles: ["label.tsx"],
      files: ["**/*.tsx"],
      rules: { "parks/icon-button-label": "error" },
    },
  ];
  expect(
    evidence(configured(overrides))?.examples.map((item) => item.kind)
  ).toEqual(["suite"]);
  const excludedOff = [
    {
      excludeFiles: ["./label.tsx"],
      files: ["**/*.tsx"],
      rules: { "parks/icon-button-label": "off" },
    },
  ];
  expect(
    evidence(configured(excludedOff, "error"))?.examples.map(
      (item) => item.kind
    )
  ).toEqual(["rule"]);
});

test("untraced helper copies leave fixture provenance unknown", () => {
  const files = changeFile(fixtureFiles(), harness, (source) =>
    source.replace(
      `cpSync(path.join(app,"lint",\`\${name}.tsx.txt\`), path.join(app,"lint",\`\${name}.tsx\`));`,
      `copyFixture(path.join(app,"lint",\`\${name}.tsx.txt\`), path.join(app,"lint",\`\${name}.tsx\`));`
    )
  );
  expect(evidence(files)?.examples).toEqual([]);
  expect(inspectJavaScript(files).findings).toEqual([]);
  const missing = fixtureFiles().filter(
    (file) => file.path !== "test/consumer/lint/label.tsx.txt"
  );
  expect(inspectJavaScript(missing).findings).toHaveLength(1);
});

test("unsupported suite operands are unknown rather than config or flag evidence", () => {
  for (const args of [
    '["oxlint","--config","lint/oxlint.json"]',
    '["oxlint","--config","lint/oxlint.json","lint/good.tsx","--quiet"]',
    '["oxlint","--config","lint/oxlint.json","--quiet"]',
  ]) {
    const files = changeFile(fixtureFiles(), harness, (source) =>
      source.replace(
        '["oxlint","--config","lint/oxlint.json","lint/good.tsx"]',
        args
      )
    );
    expect(evidence(files)?.examples.map((item) => item.kind)).toEqual([
      "rule",
    ]);
    expect(inspectJavaScript(files).findings).toEqual([]);
  }
});

test("shorthand and computed message descriptors remain unknown", () => {
  for (const message of [
    "message",
    "messageId",
    '["message"]:"Name the icon button."',
    '[key]:"Name the icon button."',
  ]) {
    const files = changeFile(fixtureFiles(), rule, (source) =>
      source.replace('message:"Name the icon button."', message)
    );
    expect(evidence(files)?.diagnosticStatus).toBe("unknown");
    expect(inspectJavaScript(files).findings).toEqual([]);
  }
});

test("copies whose sources are outside repository inspection stay unknown", () => {
  for (const from of ["../outside.tsx.txt", ".."]) {
    const copy = `cpSync(path.join(repo,"${from}"),path.join(app,"lint","label.tsx"));\n`;
    const files = changeFile(fixtureFiles(), harness, (source) =>
      source.replace('run("bunx"', `${copy}run("bunx"`)
    );
    expect(evidence(files)?.examples.map((item) => item.kind)).toEqual([
      "suite",
    ]);
    expect(inspectJavaScript(files).findings).toEqual([]);
  }
});
