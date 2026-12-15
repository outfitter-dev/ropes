import type {
  SourceTextAcknowledgmentReview,
  SourceTextAssertionDelta,
} from "./source-text-acknowledgment-review.ts";

const inlineCode = (value: string): string => {
  const longest = Math.max(
    0,
    ...(value.match(/`+/gu) ?? []).map((run) => run.length)
  );
  const fence = "`".repeat(longest + 1);
  return longest === 0
    ? `${fence}${value}${fence}`
    : `${fence} ${value} ${fence}`;
};

/** Render the structural comparison without assertion source or fingerprints. */
export const renderSourceTextAcknowledgmentReviewMarkdown = (
  review: SourceTextAcknowledgmentReview
): string => {
  const lines = [
    "## Source-text acknowledgment review",
    "",
    `- Path: ${inlineCode(review.acknowledgment.path)}`,
    `- Rule: ${inlineCode(review.acknowledgment.rule)}`,
    `- Rationale: ${review.acknowledgment.rationale}`,
    `- Status: ${review.status}`,
  ];
  if (review.unknown !== null) {
    lines.push(`- Unknown: ${review.unknown}`);
  }
  const append = (
    label: "Added" | "Removed",
    deltas: readonly SourceTextAssertionDelta[]
  ): void => {
    for (const delta of deltas) {
      const at = `${delta.location.path}:${delta.location.line}:${delta.location.column}`;
      lines.push(`- ${label}: ${delta.matcher} at ${inlineCode(at)}`);
    }
  };
  append("Added", review.added);
  append("Removed", review.removed);
  lines.push("");
  return lines.join("\n");
};
