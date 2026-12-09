const reasonFrom = (stderr: string): string =>
  stderr
    .split("\n")
    .map((line) =>
      line
        .replace(/^jq: (?:error(?: \(at [^)]*\))?: )?/u, "")
        .replace(/:$/u, "")
        .trim()
    )
    .find((line) => line !== "") ?? "jq rejected the filter";

const withoutStrayOutput = async <T>(work: () => Promise<T>): Promise<T> => {
  const original = console.error;
  console.error = () => {
    // jq-wasm may write runtime diagnostics directly to console.error before throwing.
  };
  try {
    return await work();
  } finally {
    console.error = original;
  }
};

export type JqOutcome =
  | { readonly hasOutput: boolean; readonly ok: true; readonly text: string }
  | { readonly error: string; readonly ok: false };

const formatJqLine = (line: string): string => {
  if (line.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed === "string") {
        return parsed;
      }
    } catch {
      return line;
    }
  }
  return line;
};

/**
 * Lazily evaluates a real jq expression via `jq-wasm/inline` over a JSON
 * document without loading WebAssembly unless `--jq` is used.
 */
export const filterJson = async (
  document: string,
  filter: string
): Promise<JqOutcome> => {
  const { JqError, raw } = await import("jq-wasm/inline");
  try {
    const output = await withoutStrayOutput(() =>
      raw(document, filter, ["-c", "--"])
    );
    if (output.exitCode !== 0) {
      return {
        error: `the --jq filter failed: ${reasonFrom(output.stderr)}`,
        ok: false,
      };
    }
    if (output.stdout === "") {
      return { hasOutput: false, ok: true, text: "" };
    }
    const lines = output.stdout.split("\n");
    return {
      hasOutput: true,
      ok: true,
      text: lines.map(formatJqLine).join("\n"),
    };
  } catch (error) {
    const reason =
      error instanceof JqError
        ? reasonFrom(error.stderr)
        : "jq stopped before it finished";
    return { error: `the --jq filter failed: ${reason}`, ok: false };
  }
};

/**
 * Validates jq syntax before running side-effectful commands by compiling the
 * filter inside an uncalled jq function definition.
 */
export const checkJqFilter = async (
  filter: string
): Promise<string | undefined> => {
  const checked = await filterJson(
    "{}",
    `def ropes_filter: (${filter}\n); empty`
  );
  return checked.ok ? undefined : checked.error;
};
