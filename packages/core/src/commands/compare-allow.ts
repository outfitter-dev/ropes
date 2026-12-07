import type { Adapter } from "../adapters/adapter.ts";
import { CODE_KINDS } from "../adapters/replaced.ts";
import type { AllowedCode, CodeKind } from "../adapters/replaced.ts";

const NONE: AllowedCode = new Set();

const isKind = (name: string): name is CodeKind =>
  CODE_KINDS.some((kind) => kind === name);

/** The names `--allow-code` takes: the kinds of code, then the old tools. */
export const allowNames = (adapters: readonly Adapter[]): string[] => [
  ...CODE_KINDS,
  ...new Set(
    adapters.flatMap(({ replacedTool }) =>
      replacedTool === undefined ? [] : [replacedTool]
    )
  ),
];

/** Said before anything is read, so a path that is really a name is not blamed. */
export const NO_NAME =
  "--allow-code was given no name. Write the names after it: --allow-code config extensions. It takes config, extensions, or the name of a replaced tool.";

export type Allowing =
  | {
      readonly ok: true;
      /** The kinds of the repository's code one check's old tool may run. */
      readonly of: (adapter: Adapter) => AllowedCode;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Reads the names a person allowed. A kind allows that kind for every old
 * tool. A tool's name allows every kind, for that tool alone. A name that is
 * neither is an error, and so is no name at all, so nothing is allowed by a
 * slip.
 */
export const allowing = (
  names: readonly string[] | undefined,
  adapters: readonly Adapter[]
): Allowing => {
  if (names === undefined) {
    return { of: () => NONE, ok: true };
  }
  const known = allowNames(adapters);
  const takes = `--allow-code <name>... takes one or more of: ${known.join(", ")}`;
  if (names.length === 0) {
    return { error: NO_NAME, ok: false };
  }
  const unknown = names.find((name) => !known.includes(name));
  if (unknown !== undefined) {
    return {
      error: `${takes}. \`${unknown}\` is not one of them. Every word after the flag is read as a name, so put paths before it, or after \`--\`.`,
      ok: false,
    };
  }
  const kinds = new Set(names.filter(isKind));
  return {
    of: ({ replacedTool }) =>
      replacedTool !== undefined && names.includes(replacedTool)
        ? new Set(CODE_KINDS)
        : kinds,
    ok: true,
  };
};
