import type { Adapter } from "../adapters/adapter.ts";
import { CODE_KINDS } from "../adapters/replaced.ts";
import type { AllowedCode, CodeKind } from "../adapters/replaced.ts";
import type { CodeFiles, RopesConfig } from "../contracts/config.ts";

const NONE: AllowedCode = new Set();

const isKind = (name: string): name is CodeKind =>
  CODE_KINDS.some((kind) => kind === name);

/** The built-ins are reserved even when a repository defines its own names. */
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
  "--allow-code was given no name. Write the names after it: --allow-code config extensions. It takes config, extensions, a replaced tool's name, or a name defined in ropes.toml.";

export type Allowing =
  | {
      readonly ok: true;
      /** The kinds of the repository's code one check's old tool may run. */
      readonly of: (adapter: Adapter) => AllowedCode;
    }
  | { readonly ok: false; readonly error: string };

/** A file grant must never turn into membership of the whole kind. */
const combine = (
  kinds: ReadonlySet<CodeKind>,
  entries: readonly CodeFiles[]
): AllowedCode => {
  const files = (kind: CodeKind) =>
    kinds.has(kind)
      ? []
      : [...new Set(entries.flatMap((entry) => entry[kind] ?? []))];
  const config = files("config");
  const extensions = files("extensions");
  if (config.length === 0 && extensions.length === 0) {
    return kinds;
  }
  return Object.assign(new Set(kinds), {
    files: {
      ...(config.length > 0 ? { config } : {}),
      ...(extensions.length > 0 ? { extensions } : {}),
    },
  });
};

/** Resolve names once, then give each adapter only its own grants. */
export const allowing = (
  names: readonly string[] | undefined,
  adapters: readonly Adapter[],
  table?: RopesConfig["compare"]
): Allowing => {
  if (names === undefined) {
    return { of: () => NONE, ok: true };
  }
  if (names.length === 0) {
    return { error: NO_NAME, ok: false };
  }
  const builtins = allowNames(adapters);
  const bundles = new Map(Object.entries(table?.["allow-code"] ?? {}));
  for (const name of names) {
    const tools = bundles.get(name);
    if (tools === undefined) {
      continue;
    }
    if (builtins.includes(name)) {
      return {
        error: `compare.allow-code.${name} shadows a built-in name`,
        ok: false,
      };
    }
    for (const tool of Object.keys(tools)) {
      if (isKind(tool) || !builtins.includes(tool)) {
        return {
          error: `compare.allow-code.${name} names an unknown replaced tool: ${tool}`,
          ok: false,
        };
      }
    }
  }
  const known = [...new Set([...builtins, ...[...bundles.keys()].toSorted()])];
  const takes = `--allow-code <name>... takes one or more of: ${known.join(", ")}`;
  const unknown = names.find((name) => !known.includes(name));
  if (unknown !== undefined) {
    return {
      error: `${takes}. \`${unknown}\` is not one of them. Every word after the flag is read as a name, so put paths before it, or after \`--\`.`,
      ok: false,
    };
  }
  const kinds = new Set(names.filter(isKind));
  return {
    of: ({ replacedTool }) => {
      if (replacedTool === undefined) {
        return kinds;
      }
      if (names.includes(replacedTool)) {
        return new Set(CODE_KINDS);
      }
      const entries = names.flatMap((name) => {
        const tools = bundles.get(name);
        return tools && Object.hasOwn(tools, replacedTool)
          ? (tools[replacedTool] ?? [])
          : [];
      });
      return combine(kinds, entries);
    },
    ok: true,
  };
};
