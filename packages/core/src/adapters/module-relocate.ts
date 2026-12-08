import path from "node:path";

import type { ToolTable } from "../contracts/config.ts";
import type { Wanted } from "./managed.ts";
import {
  renderModuleGenerated,
  renderModuleRootWithSettings,
} from "./module-generated.ts";
import {
  normalizeModuleImport,
  parseStaticModuleConfig,
} from "./module-literal.ts";
import type { ConfigText, Relocates, Relocation } from "./relocation.ts";

export interface ModuleRelocateOptions {
  readonly freshRoot: string;
  readonly generatedPath: string;
  readonly mode: "extends" | "spread";
  readonly pkg: string;
  readonly presetImport: string;
  readonly presetPath: string;
  readonly renderGenerated?: (
    root: string,
    table: ToolTable
  ) => Promise<Wanted>;
  readonly rootPath: string;
  readonly table: ToolTable | undefined;
  readonly tableName: string;
  readonly validateAdopt?: (settings: ToolTable) => string | undefined;
  readonly validateEject?: (table: ToolTable) => string | undefined;
}

const stop = (...reasons: readonly string[]): Relocation => ({
  ok: false,
  reasons,
});

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseToml = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = Bun.TOML.parse(text);
    return isTable(value) ? value : null;
  } catch {
    return null;
  }
};

const familyOf = (config: ConfigText, tableName: string): string[] => [
  ...config.prefix.split(".").filter((part) => part !== ""),
  "tools",
  tableName,
];

const omitKey = (
  base: Record<string, unknown>,
  key: string
): Record<string, unknown> =>
  Object.fromEntries(Object.entries(base).filter(([name]) => name !== key));

const withNested = (
  base: Record<string, unknown>,
  keys: readonly string[],
  value: Record<string, unknown> | undefined
): Record<string, unknown> => {
  const [head, ...tail] = keys;
  if (head === undefined) {
    return value ?? {};
  }
  if (tail.length === 0) {
    return value === undefined || Object.keys(value).length === 0
      ? omitKey(base, head)
      : { ...base, [head]: value };
  }
  const existing = base[head];
  const child = withNested(isTable(existing) ? existing : {}, tail, value);
  return Object.keys(child).length === 0
    ? omitKey(base, head)
    : { ...base, [head]: child };
};

const stripTomlFamily = (text: string, family: string): string => {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const kept: string[] = [];
  let skipping = false;
  const headerPattern = /^\s*\[{1,2}\s*(?<name>[^\]]+?)\s*\]{1,2}\s*(?:#.*)?$/u;
  for (const line of lines) {
    const match = headerPattern.exec(line);
    if (match !== null) {
      const name = (match.groups?.name ?? "").trim();
      skipping = name === family || name.startsWith(`${family}.`);
    }
    if (!skipping) {
      kept.push(line);
    }
  }
  return `${kept
    .join("\n")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trimEnd()}\n`;
};

const replaceTomlFamily = (
  config: ConfigText,
  beforeToml: Record<string, unknown>,
  family: readonly string[],
  value: Record<string, unknown> | undefined
): string | null => {
  const familyKey = family.join(".");
  const stripped = stripTomlFamily(config.text, familyKey);
  const block =
    value === undefined || Object.keys(value).length === 0
      ? ""
      : Bun.TOML.stringify(withNested({}, family, value)).trim();
  const next =
    block === "" ? stripped : `${stripped.trimEnd()}\n\n${block}\n`.trimStart();
  const after = parseToml(next);
  const expected = withNested(beforeToml, family, value);
  return after !== null && Bun.deepEquals(after, expected) ? next : null;
};

/**
 * Provides fail-closed `preset adopt` and `preset eject` for TypeScript
 * module configs. Any non-literal executable TypeScript is refused without
 * writing files, and `ropes.toml` comments outside the moved table are preserved.
 */
export const moduleRelocates = (options: ModuleRelocateOptions): Relocates => {
  const expectedImports = [options.generatedPath, options.presetPath];
  const generatedImport = `./${options.generatedPath}`;
  const normalizedGenerated = normalizeModuleImport(options.generatedPath);
  const renderBelow = (root: string, table: ToolTable): Promise<Wanted> =>
    options.renderGenerated === undefined
      ? Promise.resolve(
          renderModuleGenerated({
            mode: options.mode,
            pkg: options.pkg,
            presetImport: options.presetImport,
            table,
            tableName: options.tableName,
          })
        )
      : options.renderGenerated(root, table);

  const adopt = async (
    root: string,
    config: ConfigText
  ): Promise<Relocation> => {
    const handle = Bun.file(path.join(root, options.rootPath));
    if (!(await handle.exists())) {
      return { files: [], notes: [], ok: true };
    }
    const current = await handle.text();
    const parsed = parseStaticModuleConfig(current, {
      expectedImports,
      mode: options.mode,
      pkg: options.pkg,
      rootPath: options.rootPath,
    });
    if (!parsed.ok) {
      return stop(parsed.reason);
    }
    const existing = options.table ?? {};
    if (
      Object.keys(existing).length > 0 &&
      normalizeModuleImport(parsed.importedPath) !== normalizedGenerated
    ) {
      return stop(
        `${options.rootPath} does not import ${options.generatedPath} while \`[tools.${options.tableName}]\` is already configured. Run \`rope doctor --fix\` first.`
      );
    }
    if (
      Object.keys(parsed.settings).length === 0 &&
      current.trim() === options.freshRoot.trim()
    ) {
      return { files: [], notes: [], ok: true };
    }
    const adoptProblem = options.validateAdopt?.(parsed.settings);
    if (adoptProblem !== undefined) {
      return stop(adoptProblem);
    }
    const conflicts = Object.keys(parsed.settings).filter(
      (key) => key in existing
    );
    if (conflicts.length > 0) {
      return stop(
        `${options.rootPath} and \`[tools.${options.tableName}]\` both set ${conflicts.join(", ")}. Reconcile them before adopting.`
      );
    }
    const merged: ToolTable = { ...existing, ...parsed.settings };
    const beforeToml = parseToml(config.text);
    if (beforeToml === null) {
      return stop(`Ropes could not read ${config.file}.`);
    }
    const family = familyOf(config, options.tableName);
    const nextConfig =
      Object.keys(merged).length === 0
        ? config.text
        : replaceTomlFamily(config, beforeToml, family, merged);
    if (nextConfig === null) {
      return stop(
        `Ropes could not add \`[${family.join(".")}]\` to ${config.file} without altering surrounding sections. Move the settings by hand.`
      );
    }
    const below = await renderBelow(root, merged);
    if (!below.ok) {
      return stop(below.message);
    }
    const notes =
      parsed.comments.length === 0
        ? []
        : [
            `These comments in ${options.rootPath} were not carried over:\n${parsed.comments.map((line) => `  ${line}`).join("\n")}`,
          ];
    return {
      files: [
        { path: config.file, text: nextConfig },
        { path: options.generatedPath, text: below.text },
        { path: options.rootPath, text: options.freshRoot },
      ],
      notes,
      ok: true,
    };
  };

  const eject = async (
    root: string,
    config: ConfigText
  ): Promise<Relocation> => {
    const existing = options.table ?? {};
    if (Object.keys(existing).length === 0) {
      return { files: [], notes: [], ok: true };
    }
    const ejectProblem = options.validateEject?.(existing);
    if (ejectProblem !== undefined) {
      return stop(ejectProblem);
    }
    const handle = Bun.file(path.join(root, options.rootPath));
    if (await handle.exists()) {
      const current = await handle.text();
      const parsed = parseStaticModuleConfig(current, {
        expectedImports,
        mode: options.mode,
        pkg: options.pkg,
        rootPath: options.rootPath,
      });
      if (!parsed.ok) {
        return stop(parsed.reason);
      }
      if (Object.keys(parsed.settings).length > 0) {
        return stop(
          `${options.rootPath} already holds authored settings, so Ropes will not overwrite it. Move \`[tools.${options.tableName}]\` into ${options.rootPath} by hand.`
        );
      }
    }
    const beforeToml = parseToml(config.text);
    if (beforeToml === null) {
      return stop(`Ropes could not read ${config.file}.`);
    }
    const rootOut = renderModuleRootWithSettings({
      generatedImport,
      mode: options.mode,
      pkg: options.pkg,
      table: existing,
    });
    if (!rootOut.ok) {
      return stop(rootOut.message);
    }
    const below = await renderBelow(root, {});
    if (!below.ok) {
      return stop(below.message);
    }
    const family = familyOf(config, options.tableName);
    const nextConfig = replaceTomlFamily(config, beforeToml, family, undefined);
    if (nextConfig === null) {
      return stop(
        `Ropes could not remove \`[${family.join(".")}]\` from ${config.file} cleanly. Move the settings by hand.`
      );
    }
    return {
      files: [
        { path: config.file, text: nextConfig },
        { path: options.generatedPath, text: below.text },
        { path: options.rootPath, text: rootOut.text },
      ],
      notes: [],
      ok: true,
    };
  };

  return { adopt, eject };
};
