/**
 * Git environment variables that redirect `-C <dir>` or `cwd` discovery
 * onto an enclosing repository (for example inside `lefthook` hooks).
 */
export const REPO_TARGETING_GIT_ENV_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_SUPER_PREFIX",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_PREFIX",
  "GIT_QUARANTINE_PATH",
  "GIT_GRAFT_FILE",
  "GIT_SHALLOW_FILE",
  "GIT_REPLACE_REF_BASE",
  "GIT_NO_REPLACE_OBJECTS",
] as const;

const REPO_TARGETING_SET: ReadonlySet<string> = new Set(
  REPO_TARGETING_GIT_ENV_VARS
);

/** The null path Git accepts on every supported platform, including Git for Windows. */
export const GIT_NULL_DEVICE = "/dev/null";

/**
 * Returns a copy of `process.env` with repository-targeting `GIT_*` variables
 * stripped so explicit `-C <dir>` / `cwd` commands inspect the intended checkout
 * while preserving user configuration such as global ignores.
 */
export const gitSafeEnv = (
  overrides?: Readonly<Record<string, string | undefined>>
): Record<string, string | undefined> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !REPO_TARGETING_SET.has(name)
    )
  ),
  ...overrides,
});

/**
 * Returns an isolated Git environment that strips all inherited `GIT_*`
 * variables and disables global/system Git configuration for trust boundaries
 * and immutable snapshot reads.
 */
export const gitReadOnlyEnv = (
  overrides?: Readonly<Record<string, string | undefined>>
): Record<string, string | undefined> => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))
  ),
  GIT_CONFIG_GLOBAL: GIT_NULL_DEVICE,
  GIT_CONFIG_NOSYSTEM: "1",
  ...overrides,
});
