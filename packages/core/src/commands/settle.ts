import type { Adapter, AdapterDescriptor } from "../adapters/adapter.ts";
import { readPins } from "../adapters/pins.ts";
import type { PinsResult } from "../adapters/pins.ts";
import { loadConfig } from "../config/load.ts";
import type { RopesConfig } from "../contracts/config.ts";
import type { RepoRoot } from "../contracts/root.ts";
import { isWanted } from "../policy/packs.ts";
import type { Operation } from "./command.ts";
import { unknownName } from "./config-names.ts";
import { describeConfigError } from "./errors.ts";
import type { CommandDeps } from "./prepare.ts";

/**
 * Each adapter once it has read what the repository says to its engine in
 * the engine's own files. A file that cannot be read stops the run only
 * when policy asks for the adapter: one nobody switched on is left as it
 * was, and its engine's files are not Ropes's to judge.
 */
export const settle = async (
  adapters: readonly Adapter[],
  root: string,
  config: RopesConfig
): Promise<
  | { readonly ok: true; readonly adapters: readonly Adapter[] }
  | { readonly ok: false; readonly error: string }
> => {
  const read = await Promise.all(
    adapters.map(async (adapter) => ({
      adapter,
      settled: await adapter.settled?.(root),
    }))
  );
  const settled: Adapter[] = [];
  for (const { adapter, settled: now } of read) {
    if (now === undefined || now.ok) {
      settled.push(now?.adapter ?? adapter);
    } else if (isWanted(adapter.descriptor, config)) {
      return { error: now.message, ok: false };
    } else {
      settled.push(adapter);
    }
  }
  return { adapters: settled, ok: true };
};

/** The pins nearest the root: its own `mise.toml`, else the repository's. */
const pinsFor = async (root: RepoRoot): Promise<PinsResult> => {
  const near = await readPins(root.root);
  const settled =
    !near.ok || Object.keys(near.pins).length > 0 || root.vcsRoot === root.root;
  return settled ? near : await readPins(root.vcsRoot);
};

export const configuredAdapters = async (
  deps: CommandDeps,
  root: RepoRoot,
  toolRoot: string,
  rigging: boolean,
  starter?: RopesConfig
): Promise<
  Operation<{
    readonly adapters: readonly Adapter[];
    readonly descriptors: readonly AdapterDescriptor[];
    readonly effectiveConfig: RopesConfig;
    readonly owned: readonly string[];
  }>
> => {
  const [config, pins] = await Promise.all([
    loadConfig(root.root, starter),
    pinsFor(root),
  ]);
  if (!config.ok) {
    return { error: describeConfigError(config.error), ok: false };
  }
  if (!pins.ok) {
    return { error: pins.message, ok: false };
  }
  const effectiveConfig: RopesConfig = rigging
    ? {
        ...config.value,
        settings: [
          ...config.value.settings.filter(
            (entry) => entry.key !== "rigging.enabled"
          ),
          {
            key: "rigging.enabled",
            source: { kind: "default" },
            value: true,
          },
        ],
      }
    : config.value;
  const settled = await settle(
    deps.adapters(
      pins.pins,
      effectiveConfig.tools,
      effectiveConfig.editor,
      effectiveConfig.rulesLocal?.value,
      effectiveConfig.install,
      effectiveConfig.terminology,
      effectiveConfig.rigging
    ),
    toolRoot,
    effectiveConfig
  );
  if (!settled.ok) {
    return settled;
  }
  // An undivided engine reads its own file and never writes it, so the file is
  // only special while the engine is on. A preset keeps its files either way:
  // that is how setup writes them for the first time.
  const owned = settled.adapters.flatMap(({ descriptor }) =>
    descriptor.undivided === true && !isWanted(descriptor, effectiveConfig)
      ? []
      : (descriptor.owns ?? [])
  );
  const descriptors = settled.adapters.map(({ descriptor }) => descriptor);
  const unknown = unknownName(effectiveConfig, descriptors);
  if (unknown !== undefined) {
    return { error: unknown, ok: false };
  }
  return {
    ok: true,
    value: { adapters: settled.adapters, descriptors, effectiveConfig, owned },
  };
};

/** The descriptor held to its pin alone, as a strict run reads it. */
export const exactly = ({
  tested: _tested,
  ...descriptor
}: AdapterDescriptor): AdapterDescriptor => descriptor;
