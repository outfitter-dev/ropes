import type { ScriptStep } from "../contracts/inventory.ts";

export type { ScriptStep } from "../contracts/inventory.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Reject shell syntax before splitting. A quoted && must never create a new gate.
const literal = /^[\w@./: =+-]+$/u;
const reference = /^bun +run +(?<name>[\w@][\w@:.+-]*)$/u;
export const maxSteps = 256;
const maxDepth = 32;

export interface TraceEntry {
  readonly step: ScriptStep;
  readonly preHook: boolean;
}

export const traceManifest = (
  manifest: unknown,
  name: string,
  directory: string,
  callers: readonly string[]
): readonly TraceEntry[] => {
  const label = (key: string) => (directory ? `${directory}/${key}` : key);
  const scripts =
    isObject(manifest) && Object.hasOwn(manifest, "scripts")
      ? manifest.scripts
      : {};
  if (!isObject(manifest) || !isObject(scripts)) {
    return [
      {
        preHook: false,
        step: {
          chain: [...callers, label(name)],
          command: "",
          status: "invalid",
        },
      },
    ];
  }

  const result: TraceEntry[] = [];
  let stopped = false;
  const visit = (
    key: string,
    parents: readonly string[],
    hooks: boolean,
    preHook: boolean
  ) => {
    if (stopped) {
      return;
    }
    const chain = [...parents, label(key)];
    const emit = (command: string, status: ScriptStep["status"]) => {
      if (stopped) {
        return;
      }
      if (result.length === maxSteps) {
        result.push({ preHook, step: { chain, command: "", status: "limit" } });
        stopped = true;
        return;
      }
      result.push({ preHook, step: { chain, command, status } });
    };
    if (parents.includes(label(key))) {
      emit("", "cycle");
      return;
    }
    if (chain.length > maxDepth) {
      emit("", "limit");
      return;
    }
    if (!Object.hasOwn(scripts, key)) {
      emit("", "missing");
      return;
    }
    const raw = scripts[key];
    if (typeof raw !== "string" || raw.trim() === "") {
      emit("", "invalid");
      return;
    }
    if (hooks && Object.hasOwn(scripts, `pre${key}`)) {
      visit(`pre${key}`, chain, false, true);
    }
    const parts = raw.split("&&");
    if (parts.some((part) => !literal.test(part) || !part.trim())) {
      emit(raw, "opaque");
    } else {
      for (const part of parts) {
        if (stopped) {
          return;
        }
        const command = part.trim();
        const child = reference.exec(command)?.groups?.name;
        if (child === undefined) {
          emit(
            command,
            /^bun +(?:run(?: |$)|-)/u.test(command) ? "opaque" : "command"
          );
        } else {
          visit(child, chain, true, preHook);
        }
      }
    }
    if (hooks && Object.hasOwn(scripts, `post${key}`)) {
      visit(`post${key}`, chain, false, preHook);
    }
  };
  visit(name, callers, true, false);
  return result;
};

/** Trace literal Bun script references in JSON data, without resolving executables. */
export const tracePackageScript = (
  manifest: unknown,
  name = "check"
): readonly ScriptStep[] =>
  traceManifest(manifest, name, "", []).map(({ step }) => step);
