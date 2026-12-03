import ts from "typescript-parser";

import {
  defaultObject,
  literalProperty,
  location,
  parseSource,
  relativeFile,
  text,
} from "./javascript-ast.ts";
import type { EvidenceLocation } from "./javascript-types.ts";
import type { SourceFile } from "./types.ts";

interface LocalPlugin {
  entry: SourceFile;
  namespace: string;
  configuration: EvidenceLocation;
}

/** Follow declarations in native config files, retaining their local namespace. */
export const localPlugins = (files: SourceFile[]): LocalPlugin[] => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return files.flatMap((file) => {
    if (!/(?:^|\/)oxlint\.config\.m?[jt]s$/u.test(file.path)) {
      return [];
    }
    const source = parseSource(file);
    let object = defaultObject(source);
    const assignment = source.statements.find(ts.isExportAssignment);
    const exported =
      assignment !== undefined && assignment.isExportEquals !== true
        ? assignment.expression
        : undefined;
    const defineConfigs = source.statements.flatMap((item) => {
      if (
        !ts.isImportDeclaration(item) ||
        text(item.moduleSpecifier) !== "oxlint" ||
        item.importClause?.phaseModifier !== undefined
      ) {
        return [];
      }
      const bindings = item.importClause?.namedBindings;
      return bindings !== undefined && ts.isNamedImports(bindings)
        ? bindings.elements
            .filter(
              (binding) =>
                !binding.isTypeOnly &&
                (binding.propertyName ?? binding.name).text === "defineConfig"
            )
            .map((binding) => binding.name.text)
        : [];
    });
    if (
      object === undefined &&
      exported !== undefined &&
      ts.isCallExpression(exported) &&
      ts.isIdentifier(exported.expression) &&
      defineConfigs.includes(exported.expression.text) &&
      exported.arguments.length === 1
    ) {
      const [argument] = exported.arguments;
      if (argument !== undefined && ts.isObjectLiteralExpression(argument)) {
        object = argument;
      }
    }
    const plugins =
      object === undefined ? undefined : literalProperty(object, "jsPlugins");
    if (plugins === undefined || !ts.isArrayLiteralExpression(plugins)) {
      return [];
    }
    return plugins.elements.flatMap((plugin): LocalPlugin[] => {
      if (!ts.isObjectLiteralExpression(plugin)) {
        return [];
      }
      const namespace = text(literalProperty(plugin, "name"));
      const specifier = text(literalProperty(plugin, "specifier"));
      const target =
        specifier === undefined
          ? undefined
          : relativeFile(file.path, specifier);
      const entry = target === undefined ? undefined : byPath.get(target);
      if (
        namespace === undefined ||
        namespace.trim() === "" ||
        /[\p{Cc}\p{Cf}]/u.test(namespace) ||
        entry === undefined
      ) {
        return [];
      }
      return [{ configuration: location(file, plugin), entry, namespace }];
    });
  });
};
