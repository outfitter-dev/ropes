import { z } from "zod";

import { ProvenanceSchema } from "./plan.ts";

export const EnforcementLevelSchema = z.enum(["advisory", "blocking"]);
export type EnforcementLevel = z.infer<typeof EnforcementLevelSchema>;

export const EnforcementSettingSchema = z.union(
  [
    EnforcementLevelSchema,
    z.iso.date({ error: "Use a real, quoted UTC date in YYYY-MM-DD form." }),
  ],
  {
    error:
      'Use "advisory", "blocking", or a quoted UTC date in YYYY-MM-DD form.',
  }
);
export type EnforcementSetting = z.infer<typeof EnforcementSettingSchema>;

export const EnforcementSchema = z
  .object({ level: EnforcementLevelSchema, source: ProvenanceSchema })
  .readonly();

export const ENFORCEMENT_PREFIX = "rules.enforcement.";

/** In place of a rule, every rule of one tool: `"<tool>/*"`. */
export const ANY_RULE = "*";

/**
 * The rule of a finding that says the tool could not parse the file, so the
 * tool checked nothing in it. Every adapter that reports one uses this id.
 */
export const UNPARSED_RULE = "syntax";

/** The rule family of settings two configs state differently. */
export const DRIFT_RULE = "shared-fact";

/** Rule ids under these prefixes are reports Ropes makes, not a tool's rules. */
const OWN_RULE_PREFIXES = ["ropes/", `${DRIFT_RULE}/`];

/**
 * True for a rule a tool-level setting can reach. A file the tool could not
 * parse was not checked, and a report Ropes makes about a tool (a conflicting
 * fix, settings that disagree) is no rule of that tool. Both always block.
 */
export const toolOwned = (rule: string): boolean =>
  rule !== UNPARSED_RULE &&
  !OWN_RULE_PREFIXES.some((prefix) => rule.startsWith(prefix));

/**
 * The key for a rule of a tool that ships its own rules: the finding's
 * `source`, a slash, and the finding's `rule`, as a report prints them.
 */
export const toolRuleKey = (source: string, rule: string): string =>
  `${ENFORCEMENT_PREFIX}${source}/${rule}`;
