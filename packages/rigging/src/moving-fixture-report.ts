import type { MovingFixtureEvidence } from "./moving-fixtures.ts";

export const movingFixtureLimitations = [
  "Opt-in advisory: candidate sites do not change the verdict or exit code.",
  "Arithmetic sites are reported without proving downstream assertion use.",
  "Only parsed JavaScript/TypeScript test/spec files and test directories are inspected; test, fixture and mock producers are excluded by path convention.",
  "Relative source imports, re-exports, const aliases and literal properties resolve against supplied files; package aliases, tsconfig paths, dynamic properties, function results and malformed test files remain unknown.",
  "Expected values cover supported expect matchers using bun:test, vitest, @jest/globals or an unbound global expect. Other harnesses remain unknown.",
  "Static references do not establish runtime values, immutability, test intent or a missing independent oracle.",
  "Traversal is bounded to 256 symbols; deeper alias chains remain unknown. Source barrels re-exporting test/fixture modules are conservatively excluded, including unrelated exports.",
];

export const renderMovingFixtures = (
  sites: readonly MovingFixtureEvidence[]
): string => {
  const lines = [
    "",
    "### Moving-fixture review evidence",
    "",
    `${sites.length} candidate sites. Review whether an independent oracle matters.`,
    "",
    ...movingFixtureLimitations.map((limitation) => `- ${limitation}`),
    "",
  ];
  for (const site of sites) {
    const producers = site.producers
      .map(
        (item) =>
          `${item.identifier} at ${item.path}:${item.line}:${item.column}`
      )
      .join(", ");
    lines.push(
      `- ${site.path}:${site.line}:${site.column} (${site.kind}): ${JSON.stringify(site.expression)}; producer ${producers}; ${site.confidence}. ${site.limitation}`
    );
  }
  return `${lines.join("\n")}\n`;
};
