import ts from "typescript-parser";

export type ReadKind = "bun-file" | "read-file" | "read-file-sync";

const fsModules = new Set(["node:fs", "node:fs/promises"]);

const moduleName = (node: ts.ImportDeclaration): string | undefined =>
  ts.isStringLiteral(node.moduleSpecifier)
    ? node.moduleSpecifier.text
    : undefined;

export const functionLike = (node: ts.Node): boolean =>
  ts.isArrowFunction(node) ||
  ts.isConstructorDeclaration(node) ||
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isGetAccessorDeclaration(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isSetAccessorDeclaration(node);

const ownerOf = (node: ts.Node | undefined): ts.Node | undefined => {
  let current = node;
  while (current !== undefined) {
    if (functionLike(current)) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
};

const bindingNames = (name: ts.BindingName): readonly string[] => {
  if (ts.isIdentifier(name)) {
    return [name.text];
  }
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name)
  );
};

const declaredNames = (node: ts.Node): readonly string[] => {
  if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
    return bindingNames(node.name);
  }
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
    return node.name === undefined ? [] : [node.name.text];
  }
  return [];
};

const enclosingOwners = (node: ts.Node): ReadonlySet<ts.Node | undefined> => {
  const owners = new Set<ts.Node | undefined>([undefined]);
  let current: ts.Node | undefined = node;
  while (current !== undefined) {
    if (functionLike(current)) {
      owners.add(current);
    }
    current = current.parent;
  }
  return owners;
};

const shadowed = (
  source: ts.SourceFile,
  call: ts.CallExpression,
  name: string
): boolean => {
  // Expression names bind inside the expression, never in the enclosing scope.
  const local = ts.findAncestor(
    call,
    (node) =>
      (ts.isFunctionExpression(node) || ts.isClassExpression(node)) &&
      node.name?.text === name
  );
  if (local !== undefined) {
    return true;
  }
  const owners = enclosingOwners(call);
  let found = false;
  const visit = (node: ts.Node): void => {
    if (
      !found &&
      declaredNames(node).includes(name) &&
      owners.has(ownerOf(node.parent))
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

interface ImportedBinding {
  readonly imported: string;
  readonly local: string;
  readonly module: string;
  readonly namespace: boolean;
  readonly runtime: boolean;
}

const imports = (source: ts.SourceFile): readonly ImportedBinding[] =>
  source.statements.flatMap((statement): ImportedBinding[] => {
    if (!ts.isImportDeclaration(statement)) {
      return [];
    }
    const module = moduleName(statement);
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    if (module === undefined || clause === undefined) {
      return [];
    }
    const found: ImportedBinding[] =
      clause.name === undefined
        ? []
        : [
            {
              imported: "default",
              local: clause.name.text,
              module,
              namespace: false,
              runtime: clause.phaseModifier === undefined,
            },
          ];
    if (bindings === undefined) {
      return found;
    }
    if (ts.isNamespaceImport(bindings)) {
      found.push({
        imported: "*",
        local: bindings.name.text,
        module,
        namespace: true,
        runtime: clause.phaseModifier === undefined,
      });
      return found;
    }
    found.push(
      ...bindings.elements.map((element) => ({
        imported: (element.propertyName ?? element.name).text,
        local: element.name.text,
        module,
        namespace: false,
        runtime: clause.phaseModifier === undefined && !element.isTypeOnly,
      }))
    );
    return found;
  });

const supportedFsRead = (
  module: string,
  imported: string
): ReadKind | undefined => {
  if (!fsModules.has(module)) {
    return undefined;
  }
  if (imported === "readFile") {
    return "read-file";
  }
  return imported === "readFileSync" && module === "node:fs"
    ? "read-file-sync"
    : undefined;
};

export const readKind = (
  source: ts.SourceFile,
  call: ts.CallExpression
): ReadKind | undefined => {
  const bindings = imports(source);
  if (ts.isIdentifier(call.expression)) {
    const local = call.expression.text;
    if (shadowed(source, call, local)) {
      return undefined;
    }
    const binding = bindings.find(
      (item) => item.runtime && !item.namespace && item.local === local
    );
    return binding === undefined
      ? undefined
      : supportedFsRead(binding.module, binding.imported);
  }
  if (!ts.isPropertyAccessExpression(call.expression)) {
    return undefined;
  }
  const receiver = call.expression.expression;
  const member = call.expression.name.text;
  if (!ts.isIdentifier(receiver) || shadowed(source, call, receiver.text)) {
    return undefined;
  }
  if (receiver.text === "Bun" && member === "file") {
    return bindings.some(({ local }) => local === "Bun")
      ? undefined
      : "bun-file";
  }
  const binding = bindings.find(
    (item) =>
      item.runtime &&
      (item.namespace || item.imported === "default") &&
      item.local === receiver.text
  );
  return binding === undefined
    ? undefined
    : supportedFsRead(binding.module, member);
};
