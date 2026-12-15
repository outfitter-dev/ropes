import { expect, test } from "bun:test";

import {
  renderSourceTextAcknowledgmentReviewMarkdown,
  reviewSourceTextAcknowledgment,
} from "../src/index.ts";
import type { SourceFile, SourceTextAcknowledgment } from "../src/index.ts";

const acknowledgment: SourceTextAcknowledgment = {
  path: "tests/tokens.test.ts",
  rationale: "Protects the public token contract.",
  rule: "source-text-test",
};

const source = (content: string, path = acknowledgment.path): SourceFile => ({
  content,
  path,
});

const assertion = (value: string): string =>
  `expect(await Bun.file("src/tokens.ts").text()).toContain("${value}");`;

test("flags appended and prepended assertions without losing duplicates", () => {
  const reviewed = source(
    ['test("tokens", async () => {', `  ${assertion("old")}`, "});", ""].join(
      "\n"
    )
  );
  const appended = source(
    [
      'test("tokens", async () => {',
      `  ${assertion("old")}`,
      `  ${assertion("new")}`,
      "});",
      "",
    ].join("\n")
  );
  const prepended = source(
    [
      'test("tokens", async () => {',
      `  ${assertion("old")}`,
      `  ${assertion("old")}`,
      "});",
      "",
    ].join("\n")
  );

  const appendReview = reviewSourceTextAcknowledgment(
    reviewed,
    appended,
    acknowledgment
  );
  expect(appendReview).toMatchObject({
    acknowledgment,
    added: [{ matcher: "to-contain" }],
    removed: [],
    status: "changed",
    unknown: null,
  });
  expect(appendReview.added[0]?.location.line).toBe(3);

  const prependReview = reviewSourceTextAcknowledgment(
    reviewed,
    prepended,
    acknowledgment
  );
  expect(prependReview).toMatchObject({
    added: [{ matcher: "to-contain" }],
    removed: [],
    status: "changed",
    unknown: null,
  });
  expect(prependReview.added[0]?.location.line).toBe(3);
});

test("flags appended and prepended unsupported expect matchers generically", () => {
  const reviewed = source(assertion("old"));
  const appended = source(
    [
      assertion("old"),
      'expect(await Bun.file("src/b.ts").text()).toStrictEqual("b");',
    ].join("\n")
  );
  const prepended = source(
    [
      'expect(await Bun.file("src/c.ts").text()).toProtectContract("c");',
      assertion("old"),
    ].join("\n")
  );

  expect(
    reviewSourceTextAcknowledgment(reviewed, appended, acknowledgment)
  ).toMatchObject({
    added: [{ matcher: "other-expect" }],
    removed: [],
    status: "changed",
    unknown: null,
  });
  expect(
    reviewSourceTextAcknowledgment(reviewed, prepended, acknowledgment)
  ).toMatchObject({
    added: [{ matcher: "other-expect" }],
    removed: [],
    status: "changed",
    unknown: null,
  });
});

test("does not classify expect helpers as custom assertion matchers", () => {
  const reviewed = source(assertion("old"));
  const current = source(
    [
      "expect.assertions(1);",
      "expect.extend({ toProtectContract() {} });",
      assertion("old"),
    ].join("\n")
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

test("reports changed literals and obligations as replacement deltas", () => {
  const reviewed = source(
    [
      'test("tokens", async () => {',
      `  ${assertion("old")}`,
      '  expect("abc".includes("b")).toBe(true);',
      "});",
      "",
    ].join("\n")
  );
  const current = source(
    [
      'test("tokens", async () => {',
      `  ${assertion("new")}`,
      '  expect("abc".includes("c")).toEqual(true);',
      "});",
      "",
    ].join("\n")
  );

  const review = reviewSourceTextAcknowledgment(
    reviewed,
    current,
    acknowledgment
  );
  expect(review.status).toBe("changed");
  expect(review.added.map(({ matcher }) => matcher)).toEqual([
    "to-contain",
    "to-equal",
    "includes",
  ]);
  expect(review.removed.map(({ matcher }) => matcher)).toEqual([
    "to-contain",
    "to-be",
    "includes",
  ]);
});

test("ignores trivia and test-title changes around unchanged assertions", () => {
  const reviewed = source(
    [
      'test("old title", async () => {',
      '  expect(await Bun.file("src/tokens.ts").text()).toMatch(/public/u);',
      "});",
      "",
    ].join("\n")
  );
  const current = source(
    [
      'test("new title", async () => {',
      "  expect( /* read */ await Bun.file('src/tokens.ts').text() )",
      "    .toMatch( /public/u );",
      "});",
      "",
    ].join("\n")
  );

  expect(
    reviewSourceTextAcknowledgment(reviewed, current, acknowledgment)
  ).toEqual({
    acknowledgment,
    added: [],
    removed: [],
    status: "unchanged",
    unknown: null,
  });
});

test("keeps missing, malformed, unsupported and renamed inputs unknown", () => {
  const valid = source(assertion("old"));
  const cases = [
    reviewSourceTextAcknowledgment(undefined, valid, acknowledgment),
    reviewSourceTextAcknowledgment(valid, undefined, acknowledgment),
    reviewSourceTextAcknowledgment(source("expect("), valid, acknowledgment),
    reviewSourceTextAcknowledgment(
      valid,
      source(valid.content, "tests/renamed.test.ts"),
      acknowledgment
    ),
    reviewSourceTextAcknowledgment(valid, valid, {
      ...acknowledgment,
      rule: "recurring-suppression-reason",
    }),
  ];

  expect(cases.map(({ unknown }) => unknown)).toEqual([
    "reviewed-source-missing",
    "current-source-missing",
    "reviewed-source-malformed",
    "path-mismatch",
    "rule-unsupported",
  ]);
  expect(
    cases.every(
      ({ added, removed, status }) =>
        status === "unknown" && added.length === 0 && removed.length === 0
    )
  ).toBe(true);
});

test("renders only rationale, structural categories and locations", () => {
  const reviewed = source(assertion("old-secret-sentinel"));
  const current = source(assertion("new-secret-sentinel"));
  const markdown = renderSourceTextAcknowledgmentReviewMarkdown(
    reviewSourceTextAcknowledgment(reviewed, current, acknowledgment)
  );

  expect(markdown).toContain(acknowledgment.rationale);
  expect(markdown).toContain("Added: to-contain");
  expect(markdown).toContain("Removed: to-contain");
  expect(markdown).not.toContain("old-secret-sentinel");
  expect(markdown).not.toContain("new-secret-sentinel");
  expect(markdown).not.toContain("sha256");
});
