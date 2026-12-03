import { expect, test } from "bun:test";

import { inspectJavaScript } from "../src/javascript.ts";
import { changeFile, fixtureFiles } from "./javascript-fixture.ts";

const harness = "scripts/consumer.ts";
const rule = "packages/ui/oxlint/label.mjs";
const config = "test/consumer/lint/oxlint.json";
const evidence = (files = fixtureFiles()) => inspectJavaScript(files).rules[0];

test("traces public registration, literal message and distinct consumer declarations", () => {
  const result = inspectJavaScript(fixtureFiles());
  expect(result.findings).toEqual([]);
  expect(result.rules).toMatchObject([
    {
      diagnosticStatus: "present",
      diagnostics: [{ path: rule }],
      examples: [
        {
          fixture: "test/consumer/lint/good.tsx.txt",
          kind: "suite",
          present: true,
        },
        {
          fixture: "test/consumer/lint/label.tsx.txt",
          kind: "rule",
          present: true,
        },
      ],
      id: "parks/icon-button-label",
    },
  ]);
});

test("empty diagnostics and missing declared example files produce findings", () => {
  const files = changeFile(fixtureFiles(), rule, (text) =>
    text.replace("Name the icon button.", "")
  );
  expect(inspectJavaScript(files).findings).toHaveLength(1);
  for (const name of ["good", "label"]) {
    const missing = fixtureFiles().filter(
      (file) => file.path !== `test/consumer/lint/${name}.tsx.txt`
    );
    expect(inspectJavaScript(missing).findings).toHaveLength(1);
    expect(
      evidence(missing)?.examples.some((example) => !example.present)
    ).toBe(true);
  }
});

test("dynamic diagnostics and unrelated tests remain unknown", () => {
  const files = changeFile(fixtureFiles(), rule, (text) =>
    text.replace('"Name the icon button."', "messageFor(node)")
  );
  expect(evidence(files)?.diagnosticStatus).toBe("unknown");
  expect(inspectJavaScript(files).findings).toEqual([]);
  const identified = changeFile(fixtureFiles(), rule, (source) =>
    source.replace(
      'message:"Name the icon button."',
      'messageId:"missing-name"'
    )
  );
  expect(evidence(identified)?.diagnosticStatus).toBe("unknown");
  const spread = changeFile(fixtureFiles(), rule, (source) =>
    source.replace(
      'message:"Name the icon button."',
      'message:"Name the icon button.",...descriptor'
    )
  );
  expect(evidence(spread)?.diagnosticStatus).toBe("unknown");
  expect(inspectJavaScript(spread).findings).toEqual([]);
  const unrelated = changeFile(fixtureFiles(), harness, (text) =>
    text.replace(
      '[["label","icon-button-label"]]',
      '[["label","another-rule"]]'
    )
  );
  expect(evidence(unrelated)?.examples.map((example) => example.kind)).toEqual([
    "suite",
  ]);
  expect(
    evidence(unrelated)?.limitations.some((message) =>
      message.includes("No supported per-rule")
    )
  ).toBe(true);
});

test("every negative assertion and JSON transport must match its own result", () => {
  const changes: [string, string][] = [
    ["result.status !== 1", "other.status !== 1"],
    ["report.diagnostics.length !== 1", "report.diagnostics.length !== 2"],
    [`parks(\${rule})`, `another(\${rule})`],
    ['"--format","json"', '"--format","stylish","json"'],
    ["JSON.parse(result.stdout)", "JSON.parse(other.stdout)"],
  ];
  for (const [before, after] of changes) {
    const changed = changeFile(fixtureFiles(), harness, (text) =>
      text.replace(before, after)
    );
    expect(evidence(changed)?.examples.map((example) => example.kind)).toEqual([
      "suite",
    ]);
  }
});

test("the passing wrapper needs a checked spawn result and malformed calls are safe", () => {
  const changed = changeFile(fixtureFiles(), harness, (text) =>
    text.replace("result.status !== 0", "result.status === 0")
  );
  expect(evidence(changed)?.examples.map((example) => example.kind)).toEqual([
    "rule",
  ]);
  const malformed = changeFile(fixtureFiles(), harness, (text) =>
    text.replace(
      'spawnSync(command, args, {cwd, stdio:"inherit"})',
      "spawnSync()"
    )
  );
  expect(() => evidence(malformed)).not.toThrow();
});

test("configuration applies to the actual fixture path and later off overrides win", () => {
  const mismatch = changeFile(fixtureFiles(), config, (text) =>
    text.replace("**/*.tsx", "**/*.md")
  );
  expect(evidence(mismatch)?.examples).toEqual([]);
  const disabled = changeFile(fixtureFiles(), config, () =>
    JSON.stringify({
      jsPlugins: ["@example/ui/oxlint"],
      overrides: [
        { files: ["**/*.tsx"], rules: { "parks/icon-button-label": "error" } },
        { files: ["**/*.tsx"], rules: { "parks/icon-button-label": "off" } },
      ],
    })
  );
  expect(evidence(disabled)?.examples).toEqual([]);
});

test("copy order and block shadows preserve actual fixture provenance", () => {
  const extra =
    'cpSync(path.join(app,"lint","other.tsx.txt"),path.join(app,"lint","label.tsx"));\n';
  const overwritten = changeFile(fixtureFiles(), harness, (text) =>
    text.replace('run("bunx"', `${extra}run("bunx"`)
  );
  expect(
    evidence(overwritten)?.examples.find((example) => example.kind === "rule")
      ?.fixture
  ).toBe("test/consumer/lint/other.tsx.txt");
  const later = changeFile(fixtureFiles(), harness, (text) => text + extra);
  expect(
    evidence(later)?.examples.find((example) => example.kind === "rule")
      ?.fixture
  ).toBe("test/consumer/lint/label.tsx.txt");
  for (const declaration of ["const", "let"]) {
    const shadowed = changeFile(fixtureFiles(), harness, (text) =>
      text.replace(
        '  const result = spawnSync("bunx"',
        `  ${declaration} app = path.join(work,"elsewhere");\n  const result = spawnSync("bunx"`
      )
    );
    expect(evidence(shadowed)?.examples.map((example) => example.kind)).toEqual(
      ["suite"]
    );
  }
});
