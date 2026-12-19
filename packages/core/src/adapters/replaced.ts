import type { CodeFiles } from "../contracts/config.ts";

/** One finding, reduced to what two engines can be matched on. */
export interface Occurrence {
  /** Root-relative path. */
  readonly path: string;
  /** One-based. */
  readonly line: number;
  /** The rule's id in the spelling both engines share. */
  readonly rule: string;
}

/**
 * The kinds of code from the repository a replaced tool's setup can have it
 * run. `config` is a config file that is a script. `extensions` is code a
 * config names for the tool to load, as with a custom rule or a plugin.
 */
export const CODE_KINDS = ["config", "extensions"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];
/** Membership covers a whole kind. Individual grants never add that kind to the set. */
export type AllowedCode = ReadonlySet<CodeKind> & {
  readonly files?: CodeFiles;
};

/** One file whose code ran, or that named code that ran, and what let it. */
export interface RanCode {
  /** Root-relative. */
  readonly file: string;
  readonly kind: CodeKind;
}

/** What the tool an adapter took over from reports on some files. */
export type ReplacedRun = (
  | {
      readonly ok: true;
      /** The replaced tool's name, for messages. */
      readonly tool: string;
      readonly findings: readonly Occurrence[];
    }
  | { readonly ok: false; readonly tool: string; readonly reason: string }
) & {
  /** The repository's code that ran because it was allowed. Absent for none. */
  readonly ran?: readonly RanCode[];
};

/**
 * Runs the tool an adapter replaces, as the repository still has it set up,
 * on `paths` from the root, in a mode that only checks. Null when the
 * repository has no setup for that tool. A setup that would make the tool
 * write is an unread run, with the reason. So is one that would have it run
 * the repository's code, unless `allowed` has that kind of code.
 */
export type Replaces = (
  root: string,
  paths: readonly string[],
  allowed: AllowedCode
) => Promise<ReplacedRun | null>;

/**
 * One rule the two tools are set up differently for. A `state` is a rule one
 * of them runs and the other does not. `unstated` is a rule the replacement
 * has off that the old config does not name, so the old tool runs it when it
 * has that rule. An `option` is a setting of a rule both run.
 */
export type RuleDifference =
  | {
      readonly kind: "state";
      readonly rule: string;
      readonly replaced: "on" | "off" | "unstated";
      readonly ropes: "on" | "off";
    }
  | {
      readonly kind: "option";
      readonly rule: string;
      /** The option's name as the replacement spells it. */
      readonly option: string;
      readonly replaced: unknown;
      /** Absent when the replacement states no value for it. */
      readonly ropes?: unknown;
    };

/** How the old tool's rules differ from the replacement's, as both are set. */
export type ReplacedRules = (
  | {
      readonly ok: true;
      readonly tool: string;
      /** The old config that was read, root-relative. */
      readonly file: string;
      readonly differences: readonly RuleDifference[];
      /** What the old config says that could not be set beside a rule. */
      readonly notes: readonly string[];
    }
  | { readonly ok: false; readonly tool: string; readonly reason: string }
) & {
  /** The repository's code that ran because it was allowed. Absent for none. */
  readonly ran?: readonly RanCode[];
};

/**
 * Reads the config of the tool an adapter replaces, as data, and sets its
 * rules beside the ones the adapter's own tool resolves from the root. Null
 * when the repository has no config for the old tool. It runs the adapter's
 * tool only to ask for its settings, never the old one, and never writes. A
 * config that is a script is read, by running it, only when `allowed` has
 * `config`.
 */
export type ReplacedRulesOf = (
  root: string,
  allowed: AllowedCode
) => Promise<ReplacedRules | null>;
