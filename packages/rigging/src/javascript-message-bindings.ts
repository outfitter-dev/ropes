import ts from "typescript-parser";

const propertyName = (node: ts.Identifier) => {
  const { parent } = node;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node)
  );
};

export const exportedValue = (
  source: ts.SourceFile
): ts.Expression | undefined => {
  const assignment = source.statements.find(ts.isExportAssignment);
  if (assignment === undefined || assignment.isExportEquals === true) {
    return undefined;
  }
  let value: ts.Expression | undefined = assignment.expression;
  if (ts.isIdentifier(value)) {
    const name = value.text;
    const declarations = source.statements.flatMap((statement) =>
      ts.isVariableStatement(statement) &&
      statement.declarationList.getFirstToken(source)?.kind ===
        ts.SyntaxKind.ConstKeyword
        ? statement.declarationList.declarations.filter(
            (item) => ts.isIdentifier(item.name) && item.name.text === name
          )
        : []
    );
    const [declaration] = declarations;
    let local = declarations.length === 1 && declaration !== undefined;
    const visit = (node: ts.Node) => {
      if (
        ts.isIdentifier(node) &&
        node.text === name &&
        !propertyName(node) &&
        node !== declaration?.name &&
        node !== assignment.expression
      ) {
        local = false;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (
      !local ||
      declaration === undefined ||
      declaration.end >= assignment.getStart(source)
    ) {
      return undefined;
    }
    value = declaration.initializer;
  }
  return value;
};

export const metadataIsLocal = (source: ts.SourceFile, freeze: boolean) => {
  let unsafe = false;
  const inspect = (node: ts.Node) => {
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      unsafe = true;
    }
    if (
      freeze &&
      ts.isIdentifier(node) &&
      node.text === "Object" &&
      !propertyName(node)
    ) {
      const { parent } = node;
      if (
        !(
          ts.isPropertyAccessExpression(parent) &&
          parent.expression === node &&
          ts.isCallExpression(parent.parent) &&
          parent.parent.expression === parent
        )
      ) {
        unsafe = true;
      }
    }
    ts.forEachChild(node, inspect);
  };
  inspect(source);
  return !unsafe;
};
