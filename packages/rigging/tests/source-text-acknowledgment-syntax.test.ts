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
