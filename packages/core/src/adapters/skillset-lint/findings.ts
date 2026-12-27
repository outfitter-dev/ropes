import { z } from "zod";

import { SeveritySchema } from "../../contracts/finding.ts";
import type { Finding } from "../../contracts/finding.ts";

export const SOURCE = "skillset";

/** Where a finding goes when Skillset names no authored file for it. */
export const MANIFEST = "skillset.yaml";

const place = {
  column: z.number().int().min(1).optional().catch(1),
  line: z.number().int().min(1).optional().catch(1),
};

/** A finding of a lint rule. `code` is the compiler's own ID, not the rule's. */
export const RuleFindingSchema = z.object({
  message: z.string().min(1),
  range: z.object({ ...place, path: z.string().min(1) }).optional(),
  ruleId: z.string().min(1),
  severity: SeveritySchema,
});

/** A diagnostic that no lint rule covers. Skillset counts it all the same. */
export const UnrecognizedSchema = z.object({
  ...place,
  code: z.string().min(1),
  message: z.string().min(1),
  path: z.string().min(1).optional(),
  severity: SeveritySchema,
});

interface Place {
  readonly column?: number | undefined;
  readonly line?: number | undefined;
  readonly path?: string | undefined;
}

const findingFrom = (
  rule: string,
  { message, severity }: Pick<Finding, "message" | "severity">,
  at: Place | undefined
): Finding => ({
  // A finding with no enforcement blocks, and a Skillset warning does not.
  ...(severity === "warning"
    ? { enforcement: { level: "advisory", source: { kind: "default" } } }
    : {}),
  fixable: false,
  message,
  path: at?.path ?? MANIFEST,
  range: { start: { column: at?.column ?? 1, line: at?.line ?? 1 } },
  rule,
  severity,
  source: SOURCE,
});

/** Every problem Skillset counted, in the order it gave them. */
export const findingsFrom = (
  listed: readonly z.infer<typeof RuleFindingSchema>[],
  unrecognized: readonly z.infer<typeof UnrecognizedSchema>[]
): Finding[] => [
  ...listed.map((item) => findingFrom(item.ruleId, item, item.range)),
  ...unrecognized.map((item) => findingFrom(item.code, item, item)),
];
