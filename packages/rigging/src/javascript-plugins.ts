import ts from "typescript-parser";

import {
  defaultObject,
  literalProperty,
  location,
  parseSource,
  relativeFile,
  text,
} from "./javascript-ast.ts";
import { localPlugins } from "./javascript-local-plugins.ts";
import type { PluginRule } from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

const record = (input: unknown): input is Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input);

const pluginEntry = (
  manifest: SourceFile,
  byPath: Map<string, SourceFile>
): { entry: SourceFile; exportName: string } | undefined => {
  let value: unknown;
  try {
    value = JSON.parse(manifest.content);
  } catch {
    return undefined;
  }
  if (
    !record(value) ||
    typeof value.name !== "string" ||
    !record(value.exports)
  ) {
    return undefined;
  }
  const exported = value.exports["./oxlint"];
  if (typeof exported !== "string") {
    return undefined;
  }
  const entryPath = relativeFile(manifest.path, exported);
  const entry = entryPath === undefined ? undefined : byPath.get(entryPath);
  return entry === undefined ? undefined : { entry, exportName: value.name };
};

const registeredRules = (
  entry: SourceFile,
  exportName: string | undefined,
  byPath: Map<string, SourceFile>,
  configuredNamespace?: string
): PluginRule[] => {
  const source = parseSource(entry);
  const plugin = defaultObject(source);
  const meta =
    plugin === undefined ? undefined : literalProperty(plugin, "meta");
  const namespace =
    configuredNamespace ??
    (meta !== undefined && ts.isObjectLiteralExpression(meta)
      ? text(literalProperty(meta, "name"))
      : undefined);
  const registrations =
    plugin === undefined ? undefined : literalProperty(plugin, "rules");
  if (
    namespace === undefined ||
    registrations === undefined ||
    !ts.isObjectLiteralExpression(registrations)
  ) {
    return [];
  }
  const rules: PluginRule[] = [];
  for (const registration of registrations.properties) {
    if (
      !ts.isPropertyAssignment(registration) ||
      !ts.isIdentifier(registration.initializer)
    ) {
      continue;
    }
    const ruleName = ts.isIdentifier(registration.name)
      ? registration.name.text
      : text(registration.name);
    if (
      ruleName === undefined ||
      literalProperty(registrations, ruleName) !== registration.initializer
    ) {
      continue;
    }
    const binding = registration.initializer.text;
    const dependency = source.statements.find(
      (statement): statement is ts.ImportDeclaration =>
        ts.isImportDeclaration(statement) &&
        statement.importClause !== undefined &&
        statement.importClause.phaseModifier === undefined &&
        statement.importClause.name?.text === binding
    );
    const specifier =
      dependency === undefined ? undefined : text(dependency.moduleSpecifier);
    const rulePath =
      specifier === undefined ? undefined : relativeFile(entry.path, specifier);
    const file = rulePath === undefined ? undefined : byPath.get(rulePath);
    if (file === undefined) {
      continue;
    }
    rules.push({
      file,
      id: `${namespace}/${ruleName}`,
      pluginExport:
        exportName === undefined ? undefined : `${exportName}/oxlint`,
      registration: location(entry, registration),
    });
  }
  return rules;
};

/** Follow the public oxlint export and literal default rule registration. */
export const pluginRules = (files: SourceFile[]): PluginRule[] => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const published = files
    .filter((file) => file.path.endsWith("package.json"))
    .flatMap((manifest) => {
      const plugin = pluginEntry(manifest, byPath);
      return plugin === undefined
        ? []
        : registeredRules(plugin.entry, plugin.exportName, byPath);
    });
  const local = localPlugins(files).flatMap((plugin) =>
    registeredRules(plugin.entry, undefined, byPath, plugin.namespace).map(
      (rule) => ({
        ...rule,
        configuration: plugin.configuration,
      })
    )
  );
  return [...published, ...local];
};
