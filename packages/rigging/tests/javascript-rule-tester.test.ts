import { expect, test } from "bun:test";

import { inspectJavaScript } from "../src/javascript.ts";
import { changeFile, fixtureFiles } from "./javascript-fixture.ts";

const testFile = "packages/ui/oxlint/tests/label.js";
const testSource = `import { RuleTester as Tester } from "oxlint/plugins-dev";
import selectedRule from "../label.mjs";
const tester = new Tester({});
tester.run("label", selectedRule, {
  valid: ["valid", {code:"valid",filename:"valid.ts"}],
  invalid: [{code:"invalid",errors:[{messageId:"label"}]}]
});`;
const files = () => [
  ...fixtureFiles(),
  { content: testSource, path: testFile },
];
const evidence = (source = files()) =>
  inspectJavaScript(source).rules[0]?.ruleTester;

test("RuleTester cases bind to imported rule with individual source locations", () => {
  expect(evidence()).toMatchObject([
    {
      invalid: { cases: [{ line: 6, path: testFile }], status: "present" },
      location: { line: 4, path: testFile },
      valid: {
        cases: [
          { line: 5, path: testFile },
          { line: 5, path: testFile },
        ],
        status: "present",
      },
    },
  ]);
  expect(inspectJavaScript(files()).findings).toEqual([]);
});

test("missing literal case groups produce findings that unrelated tests cannot replace", () => {
  for (const kind of ["valid", "invalid"]) {
    const missing = changeFile(files(), testFile, (source) =>
      source.replace(
        kind === "valid"
          ? 'valid: ["valid", {code:"valid",filename:"valid.ts"}]'
          : 'invalid: [{code:"invalid",errors:[{messageId:"label"}]}]',
        `${kind}: []`
      )
    );
    missing.push({
      content: 'test("label invalid",()=>expect(true).toBe(true));',
      path: "unrelated.test.ts",
    });
    expect(inspectJavaScript(missing).findings).toHaveLength(1);
    expect(evidence(missing)?.[0]).toMatchObject({
      [kind]: { cases: [], status: "missing" },
    });
  }
  const absent = changeFile(files(), testFile, (source) =>
    source.replace('valid: ["valid", {code:"valid",filename:"valid.ts"}],', "")
  );
  expect(evidence(absent)?.[0]?.valid.status).toBe("missing");
});

test("dynamic cases and malformed invalid assertions remain unknown", () => {
  for (const replacement of [
    "valid: cases",
    "valid: [...cases]",
    "valid: [{code:makeCode()}]",
  ]) {
    const changed = changeFile(files(), testFile, (source) =>
      source.replace(
        'valid: ["valid", {code:"valid",filename:"valid.ts"}]',
        replacement
      )
    );
    expect(evidence(changed)?.[0]?.valid.status).toBe("unknown");
    expect(inspectJavaScript(changed).findings).toEqual([]);
  }
  const unasserted = changeFile(files(), testFile, (source) =>
    source.replace('errors:[{messageId:"label"}]', "errors:[]")
  );
  expect(evidence(unasserted)?.[0]?.invalid.status).toBe("unknown");
});

test("unrelated constructors, rule imports and calls cannot supply case evidence", () => {
  const changes: [string, string][] = [
    ['"oxlint/plugins-dev"', '"unrelated-library"'],
    ["import { RuleTester as Tester }", "import type { RuleTester as Tester }"],
    ["import { RuleTester as Tester }", "import { type RuleTester as Tester }"],
    ["import selectedRule", "import type selectedRule"],
    ['"../label.mjs"', '"../other.mjs"'],
    ['tester.run("label", selectedRule', 'tester.run("label", otherRule'],
    ["new Tester({})", "createTester()"],
  ];
  for (const [before, after] of changes) {
    const changed = changeFile(files(), testFile, (source) =>
      source.replace(before, after)
    );
    expect(evidence(changed)).toEqual([]);
  }
});

test("mutating or escaping the tester prevents fixture credit", () => {
  for (const extra of [
    "tester.run = other;",
    "use(tester);",
    'tester["run"] = other;',
  ]) {
    const changed = changeFile(files(), testFile, (source) =>
      source.replace('tester.run("label"', `${extra}\ntester.run("label"`)
    );
    expect(evidence(changed)).toEqual([]);
  }
});

test("constructor and imported rule mutations leave fixture binding unknown", () => {
  for (const extra of [
    "Tester.prototype.run = other;",
    "mutate(Tester);",
    "selectedRule.create = other;",
    "mutate(selectedRule);",
    "mutate(0, selectedRule);",
    "other.run(0, selectedRule);",
  ]) {
    const changed = changeFile(files(), testFile, (source) =>
      source.replace('tester.run("label"', `${extra}\ntester.run("label"`)
    );
    expect(evidence(changed)).toEqual([]);
  }
});

test("invalid cases require meaningful diagnostic expectations", () => {
  for (const errors of ["1.5", "0", '[{messageId:" "}]', '[{message:""}]']) {
    const changed = changeFile(files(), testFile, (source) =>
      source.replace('[{messageId:"label"}]', errors)
    );
    expect(evidence(changed)?.[0]?.invalid.status).toBe("unknown");
  }
});

test("RuleTester must be constructed before its call", () => {
  const changed = changeFile(
    files(),
    testFile,
    (source) =>
      `${source.replace("const tester = new Tester({});", "")}\nconst tester = new Tester({});`
  );
  expect(evidence(changed)).toEqual([]);
});

test("automatic semicolon insertion preserves construction order", () => {
  const changed = changeFile(files(), testFile, (source) =>
    source.replace("new Tester({});", "new Tester({})")
  );
  expect(evidence(changed)?.[0]?.valid.status).toBe("present");
});

test("shorthand groups stay unknown without hiding an empty sibling", () => {
  const changed = changeFile(files(), testFile, (source) =>
    source
      .replace('valid: ["valid", {code:"valid",filename:"valid.ts"}]', "valid")
      .replace(
        'invalid: [{code:"invalid",errors:[{messageId:"label"}]}]',
        "invalid: []"
      )
  );
  expect(evidence(changed)?.[0]).toMatchObject({
    invalid: { status: "missing" },
    valid: { status: "unknown" },
  });
  expect(inspectJavaScript(changed).findings).toHaveLength(1);
});

test("value RuleTester imports are found after type-only aliases", () => {
  const changed = changeFile(files(), testFile, (source) =>
    source.replace(
      "import { RuleTester as Tester }",
      "import { type RuleTester, RuleTester as Tester }"
    )
  );
  expect(evidence(changed)?.[0]?.valid.status).toBe("present");
});

test("spread and duplicate suite properties stay unknown", () => {
  for (const replacement of ["...options", "valid: [], valid: []"]) {
    const changed = changeFile(files(), testFile, (source) =>
      source.replace(
        'valid: ["valid", {code:"valid",filename:"valid.ts"}]',
        replacement
      )
    );
    expect(evidence(changed)?.[0]?.valid.status).toBe("unknown");
    expect(inspectJavaScript(changed).findings).toEqual([]);
  }
});
