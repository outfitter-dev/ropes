import { expect, test } from "bun:test";

import { inspectMovingFixtures } from "../src/moving-fixtures.ts";

const production = {
  content: `export const LIMIT = 10;
export const POLICY = { budget: 20 };
export const compute = () => 10;
export function calculate() { return 10; }
`,
  path: "src/policy.ts",
};
const inspect = (
  content: string,
  extra: { path: string; content: string }[] = []
) =>
  inspectMovingFixtures([
    production,
    ...extra,
    { content, path: "tests/policy.test.ts" },
  ]);

test("resolves imported aliases, arithmetic fixtures and moving expected values", () => {
  const sites =
    inspect(`import { LIMIT as maximum, POLICY } from '../src/policy.js';
import { expect } from 'bun:test';
const fixture = maximum + 1;
expect(run(fixture)).toBe(POLICY.budget);
expect(run(0)).not.toEqual(maximum * 2);
`);
  expect(sites.map((site) => [site.kind, site.expression])).toEqual([
    ["arithmetic-fixture", "maximum + 1"],
    ["derived-expectation", "POLICY.budget"],
    ["derived-expectation", "maximum * 2"],
  ]);
  expect(sites[0]).toMatchObject({
    column: 17,
    confidence: "resolved-source-reference",
    line: 3,
    path: "tests/policy.test.ts",
    producers: [
      { column: 14, identifier: "LIMIT", line: 1, path: "src/policy.ts" },
    ],
  });
  expect(sites[1]?.producers[0]?.identifier).toBe("POLICY.budget");
});

test("follows test-local constants, namespace imports and a local re-export", () => {
  const sites = inspect(
    `import * as policy from '../src/barrel';
const limit = policy.LIMIT;
const fixture = (limit + 1) * 2;
expect(2).toBe(limit);
`,
    [{ content: "export { LIMIT } from './policy';", path: "src/barrel.ts" }]
  );
  expect(sites).toHaveLength(2);
  expect(sites[0]?.producers[0]?.identifier).toBe("LIMIT");
  expect(sites[0]?.producers[0]?.path).toBe("src/policy.ts");
});

test("does not flag prose, literal oracles, imported functions or source-only arithmetic", () => {
  expect(
    inspect(`import { LIMIT, calculate, compute } from '../src/policy';
const prose = 'LIMIT + 1; expect(result).toBe(LIMIT)';
// const fixture = LIMIT + 1;
const literal = 10 + 1;
expect(calculate(LIMIT + 1)).toBe(11);
expect(1).toBe(calculate());
expect(1).toBe(compute);
`).map((site) => site.expression)
  ).toEqual(["LIMIT + 1"]);
  expect(
    inspectMovingFixtures([
      production,
      {
        content: "import { LIMIT } from './policy'; const a = LIMIT + 1;",
        path: "src/consumer.ts",
      },
    ])
  ).toEqual([]);
});

test("does not attribute shadowed bindings or fixture/test imports to production", () => {
  expect(
    inspect(
      `import { LIMIT } from '../src/policy';
import { FIXTURE } from './fixtures/data';
import { HELPER } from './helpers.test';
function check(LIMIT: number) { const fixture = LIMIT + 1; expect(1).toBe(LIMIT); }
{ const LIMIT = 5; expect(1).toBe(LIMIT); }
const fixture = FIXTURE + 1;
expect(1).toBe(HELPER);
`,
      [
        {
          content: "export const FIXTURE = 10;",
          path: "tests/fixtures/data.ts",
        },
        { content: "export const HELPER = 10;", path: "tests/helpers.test.ts" },
      ]
    )
  ).toEqual([]);
});

test("does not treat a local expect function or arbitrary method as a harness", () => {
  expect(
    inspect(`import { LIMIT } from '../src/policy';
function expect(value: number) { return { toBe(expected: number) {} }; }
expect(1).toBe(LIMIT);
object.toBe(LIMIT);
`)
  ).toEqual([]);
});

test("leaves external, unresolved, dynamic and malformed evidence unknown", () => {
  expect(
    inspect(`import { LIMIT } from 'external';
const fixture = LIMIT + 1;
expect(1).toBe(LIMIT);
`)
  ).toEqual([]);
  expect(inspect("const fixture = ;")).toEqual([]);
});

test("excludes test re-exports and named fixture files, including namespace use", () => {
  expect(
    inspect(
      `import { LIMIT } from './barrel';
import * as fixture from '../src/fixture';
const a = LIMIT + 1;
expect(1).toBe(fixture.LIMIT);
`,
      [
        {
          content: "export { LIMIT } from '../src/policy';",
          path: "tests/barrel.ts",
        },
        {
          content: "export { LIMIT } from './policy';",
          path: "src/fixture.ts",
        },
      ]
    )
  ).toEqual([]);
});

test("supports a literal indexed property and aliased harness import", () => {
  const sites = inspect(`import { POLICY } from '../src/policy';
import { expect as check } from 'vitest';
check(20).toBe(POLICY['budget']);`);
  expect(sites[0]?.producers[0]?.identifier).toBe("POLICY.budget");
});

test("ignores erased type references, unrelated globals and dynamic property keys", () => {
  expect(
    inspect(`import { LIMIT, POLICY } from '../src/policy';
const key = LIMIT;
expect(1).toBe(10 as typeof LIMIT);
expect(1).toBe(POLICY[key]);
`)
  ).toEqual([]);
  expect(
    inspectMovingFixtures([
      { content: "const GLOBAL_LIMIT = 10;", path: "src/legacy.ts" },
      { content: "expect(1).toBe(GLOBAL_LIMIT);", path: "tests/a.test.ts" },
    ])
  ).toEqual([]);
});

test("does not follow constants through an imported fixture declaration", () => {
  expect(
    inspect(
      `import { FIXTURE } from '../src/barrel'; expect(1).toBe(FIXTURE);`,
      [
        {
          content:
            "import { LIMIT } from '../../src/policy'; export const FIXTURE = LIMIT;",
          path: "tests/fixtures/helper.ts",
        },
        {
          content: "export { FIXTURE } from '../tests/fixtures/helper';",
          path: "src/barrel.ts",
        },
      ]
    )
  ).toEqual([]);
});

test("retains values behind erased annotations and property aliases", () => {
  const sites = inspect(`import { LIMIT, POLICY } from '../src/policy';
const settings = POLICY;
expect(1).toBe(LIMIT as number);
expect(1).toBe(settings.budget);
`);
  expect(sites.map((site) => site.producers[0]?.identifier)).toEqual([
    "LIMIT",
    "POLICY.budget",
  ]);
});

test("bounds long alias chains without overflowing the inspector stack", () => {
  const aliases = Array.from(
    { length: 30_000 },
    (_, index) =>
      `const a${index} = ${index === 0 ? "LIMIT" : `a${index - 1}`};`
  ).join("\n");
  expect(
    inspect(
      `import { LIMIT } from '../src/policy';\n${aliases}\nexpect(1).toBe(a29999);`
    )
  ).toEqual([]);
});

test("rejects source barrels that re-export through fixture paths", () => {
  expect(
    inspect(`import { LIMIT } from '../src/barrel'; expect(1).toBe(LIMIT);`, [
      {
        content: "export { LIMIT } from '../src/policy';",
        path: "fixtures/barrel.ts",
      },
      {
        content: "export { LIMIT } from '../fixtures/barrel';",
        path: "src/barrel.ts",
      },
    ])
  ).toEqual([]);
});

test("excludes source constants resolving to syntactically declared functions", () => {
  expect(
    inspect(`import { alias } from '../src/callable'; expect(1).toBe(alias);`, [
      {
        content:
          "export function calculate() { return 10; } export const alias = calculate;",
        path: "src/callable.ts",
      },
    ])
  ).toEqual([]);
});

test("treats exhausted source re-export provenance as unknown", () => {
  const barrels = Array.from({ length: 260 }, (_, index) => ({
    content: `export { LIMIT } from '${index === 259 ? "../fixtures/barrel" : `./barrel${index + 1}`}';`,
    path: `src/barrel${index}.ts`,
  }));
  expect(
    inspect("import { LIMIT } from '../src/barrel0'; expect(1).toBe(LIMIT);", [
      ...barrels,
      {
        content: "export { LIMIT } from '../src/policy';",
        path: "fixtures/barrel.ts",
      },
    ])
  ).toEqual([]);
});
