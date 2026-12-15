import { expect, test } from "bun:test";

import { reviewSourceTextAcknowledgment } from "../src/index.ts";
import type { SourceFile, SourceTextAcknowledgment } from "../src/index.ts";

const acknowledgment: SourceTextAcknowledgment = {
  path: "tests/tokens.test.ts",
  rationale: "Protects the public token contract.",
  rule: "source-text-test",
};

const source = (content: string): SourceFile => ({
  content,
  path: acknowledgment.path,
});

test("direct custom matchers stay distinct from member predicates", () => {
  const review = reviewSourceTextAcknowledgment(
    source(""),
    source(
      "expect(value).includes(needle); expect(value).not.matchAll(pattern);"
    ),
    acknowledgment
  );
  expect(review.added.map((item) => item.matcher)).toEqual([
    "other-expect",
    "other-expect",
  ]);
});

const templateAssertion = (gap: string): string =>
  `expect(value).toContain(\`a \${name}${gap}b\`);`;

test("preserves regex and interpolated template whitespace as syntax", () => {
  const reviewed = source(
    ["expect(readFileSync(p)).toMatch(/a b/);", templateAssertion(" ")].join(
      "\n"
    )
  );
  const current = source(
    ["expect(readFileSync(p)).toMatch(/a  b/);", templateAssertion("  ")].join(
      "\n"
    )
  );
  const review = reviewSourceTextAcknowledgment(
    reviewed,
    current,
    acknowledgment
  );

  expect(review.added.map(({ matcher }) => matcher)).toEqual([
    "to-match",
    "to-contain",
  ]);
  expect(review.removed.map(({ matcher }) => matcher)).toEqual([
    "to-match",
    "to-contain",
  ]);
  expect(review.status).toBe("changed");
});

test("ignores comments while retaining syntax around them", () => {
  const reviewed = source(
    "expect(/* reviewed */ readFileSync(p)).toMatch(/a b/);"
  );
  const current = source(
    "expect( /* current comment */ readFileSync(p) ).toMatch( /a b/ );"
  );

  expect(
    reviewSourceTextAcknowledgment(reviewed, current, acknowledgment)
  ).toMatchObject({
    added: [],
    removed: [],
    status: "unchanged",
    unknown: null,
  });
});

test("preserves AST boundaries when a newline changes return semantics", () => {
  const reviewed = source(
    "expect(() => { return source; }).toMatchSnapshot();"
  );
  const current = source(
    "expect(() => { return\nsource; }).toMatchSnapshot();"
  );
  const review = reviewSourceTextAcknowledgment(
    reviewed,
    current,
    acknowledgment
  );

  expect(review.added.map(({ matcher }) => matcher)).toEqual([
    "to-match-snapshot",
  ]);
  expect(review.removed.map(({ matcher }) => matcher)).toEqual([
    "to-match-snapshot",
  ]);
});

test("ignores setup predicates but retains nested predicate changes once", () => {
  const reviewed = source(
    [
      'const included = path.includes("old");',
      "const matches = [...path.matchAll(/old/g)];",
      "const tested = /old/.test(path);",
      'expect(path.includes("nested-old")).toBe(true);',
    ].join("\n")
  );
  const setupOnly = source(
    [
      'const included = path.includes("new");',
      "const matches = [...path.matchAll(/new/g)];",
      "const tested = /new/.test(path);",
      'expect(path.includes("nested-old")).toBe(true);',
    ].join("\n")
  );
  const nestedChanged = source(
    [
      'const included = path.includes("new");',
      "const matches = [...path.matchAll(/new/g)];",
      "const tested = /new/.test(path);",
      'expect(path.includes("nested-new")).toBe(true);',
    ].join("\n")
  );

  expect(
    reviewSourceTextAcknowledgment(reviewed, setupOnly, acknowledgment)
  ).toMatchObject({ added: [], removed: [], status: "unchanged" });
  const changed = reviewSourceTextAcknowledgment(
    reviewed,
    nestedChanged,
    acknowledgment
  );
  expect(changed.added.map(({ matcher }) => matcher)).toEqual(["to-be"]);
  expect(changed.removed.map(({ matcher }) => matcher)).toEqual(["to-be"]);
});

test("preserves meaningful leading whitespace in JSX text", () => {
  const jsxAcknowledgment = {
    ...acknowledgment,
    path: "tests/tokens.test.tsx",
  };
  const reviewed = {
    content: "expect(<span>text</span>).toMatchSnapshot();",
    path: jsxAcknowledgment.path,
  };
  const current = {
    content: "expect(<span> text</span>).toMatchSnapshot();",
    path: jsxAcknowledgment.path,
  };
  const review = reviewSourceTextAcknowledgment(
    reviewed,
    current,
    jsxAcknowledgment
  );

  expect(review.added.map(({ matcher }) => matcher)).toEqual([
    "to-match-snapshot",
  ]);
  expect(review.removed.map(({ matcher }) => matcher)).toEqual([
    "to-match-snapshot",
  ]);
});

test("ignores JSDoc attached to an arrow callback inside expect", () => {
  const reviewed = source("expect(() => source).toMatchSnapshot();");
  const current = source(
    "expect(/** Explain the fixture. */ () => source).toMatchSnapshot();"
  );

  expect(
    reviewSourceTextAcknowledgment(reviewed, current, acknowledgment)
  ).toMatchObject({
    added: [],
    removed: [],
    status: "unchanged",
    unknown: null,
  });
});
