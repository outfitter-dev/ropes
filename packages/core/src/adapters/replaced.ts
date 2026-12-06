/** One finding, reduced to what two engines can be matched on. */
export interface Occurrence {
  /** Root-relative path. */
  readonly path: string;
  /** One-based. */
  readonly line: number;
  /** The rule's id in the spelling both engines share. */
  readonly rule: string;
}

/** What the tool an adapter took over from reports on some files. */
export type ReplacedRun =
  | {
      readonly ok: true;
      /** The replaced tool's name, for messages. */
      readonly tool: string;
      readonly findings: readonly Occurrence[];
    }
  | { readonly ok: false; readonly tool: string; readonly reason: string };

/**
 * Runs the tool an adapter replaces, as the repository still has it set up,
 * on `paths` from the root, in a mode that only checks. Null when the
 * repository has no setup for that tool. It never writes: a setup that
 * would make the tool write is an unread run, with the reason.
 */
export type Replaces = (
  root: string,
  paths: readonly string[]
) => Promise<ReplacedRun | null>;
