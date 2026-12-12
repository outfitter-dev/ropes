import type { ScriptStep } from "../contracts/inventory.ts";

export type { ScriptStep } from "../contracts/inventory.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Reject shell syntax before splitting. A quoted && must never create a new gate.
const literal = /^[\w@./: =+-]+$/u;
const reference = /^bun +run +(?<name>[\w@][\w@:.+-]*)$/u;
export const maxSteps = 256;
const maxDepth = 32;

export const traceManifest = (
  manifest: unknown,
  name: string,
  directory: string,
  callers: readonly string[]
): readonly ScriptStep[] => {
  const label = (key: string) => (directory ? `${directory}/${key}` : key);
  if (!isObject(manifest)) {
    return [
      { chain: [...callers, label(name)], command: "", status: "invalid" },
    ];
  }
  const scripts = Object.hasOwn(manifest, "scripts") ? manifest.scripts : {};
  if (!isObject(scripts)) {
    return [
      { chain: [...callers, label(name)], command: "", status: "invalid" },
    ];
  }

  const result: ScriptStep[] = [];
  let stopped = false;
  const emit = (
    chain: readonly string[],
    command: string,
    status: ScriptStep["status"]
  ) => {
    if (stopped) {
      return;
    }
    if (result.length === maxSteps) {
      result.push({ chain, command: "", status: "limit" });
      stopped = true;
      return;
    }
    result.push({ chain, command, status });
  };
  const visit = (key: string, parents: readonly string[], hooks: boolean) => {
    if (stopped) {
      return;
    }
    const chain = [...parents, label(key)];
    if (parents.includes(label(key))) {
      emit(chain, "", "cycle");
      return;
    }
    if (chain.length > maxDepth) {
      emit(chain, "", "limit");
      return;
    }
    if (!Object.hasOwn(scripts, key)) {
      emit(chain, "", "missing");
      return;
    }
    const raw = scripts[key];
    if (typeof raw !== "string" || raw.trim() === "") {
      emit(chain, "", "invalid");
      return;
    }
    if (hooks && Object.hasOwn(scripts, `pre${key}`)) {
      visit(`pre${key}`, chain, false);
    }
    const parts = raw.split("&&");
    if (parts.some((part) => !literal.test(part) || !part.trim())) {
      emit(chain, raw, "opaque");
    } else {
      for (const part of parts) {
        if (stopped) {
          return;
        }
        const command = part.trim();
        const child = reference.exec(command)?.groups?.name;
        if (child === undefined) {
          emit(
            chain,
            command,
            /^bun +(?:run(?: |$)|-)/u.test(command) ? "opaque" : "command"
          );
        } else {
          visit(child, chain, true);
        }
      }
    }
    if (hooks && Object.hasOwn(scripts, `post${key}`)) {
      visit(`post${key}`, chain, false);
    }
  };
  visit(name, callers, true);
  return result;
};

/** Trace literal Bun script references in JSON data, without resolving executables. */
export const tracePackageScript = (
  manifest: unknown,
  name = "check"
): readonly ScriptStep[] => traceManifest(manifest, name, "", []);
