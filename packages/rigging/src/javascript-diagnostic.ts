import ts from "typescript-parser";

import {
  defaultObject,
  location,
  parseSource,
  property,
  text,
} from "./javascript-ast.ts";
import type { EvidenceLocation, PluginRule } from "./javascript-types.ts";

interface DiagnosticEvidence {
  diagnostics: EvidenceLocation[];
  status: "present" | "missing" | "unknown";
}

const unresolvedDescriptor = (argument: ts.ObjectLiteralExpression) =>
  argument.properties.some((item) => {
    if (ts.isSpreadAssignment(item) || ts.isComputedPropertyName(item.name)) {
      return true;
    }
    const key = ts.isIdentifier(item.name) ? item.name.text : text(item.name);
    return (
      key === "messageId" ||
      (key === "message" && !ts.isPropertyAssignment(item))
    );
  });

/** Only direct literal messages in the exported rule's create method count. */
export const diagnosticEvidence = (rule: PluginRule): DiagnosticEvidence => {
  const source = parseSource(rule.file);
  const object = defaultObject(source);
  const create = object?.properties.find(
    (node): node is ts.MethodDeclaration =>
      ts.isMethodDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "create"
  );
  const [parameter] = create?.parameters ?? [];
  const context = parameter?.name;
  const diagnostics: EvidenceLocation[] = [];
  let reports = 0;
  let unknown = false;
  if (
    create?.body === undefined ||
    context === undefined ||
    !ts.isIdentifier(context)
  ) {
    return { diagnostics, status: "unknown" };
  }
  const visit = (node: ts.Node) => {
    if (
      ts.isFunctionLike(node) &&
      node.parameters.some(
        (item) => ts.isIdentifier(item.name) && item.name.text === context.text
      )
    ) {
      return;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === context.text &&
      node.expression.name.text === "report"
    ) {
      reports += 1;
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isObjectLiteralExpression(argument)) {
        const message = property(argument, "message");
        if (unresolvedDescriptor(argument)) {
          unknown = true;
          return;
        }
        if (message !== undefined && (text(message)?.trim() ?? "") !== "") {
          diagnostics.push(location(rule.file, message));
        } else if (message !== undefined && text(message) === undefined) {
          unknown = true;
        }
      } else {
        unknown = true;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(create.body);
  if (diagnostics.length > 0) {
    return { diagnostics, status: "present" };
  }
  return {
    diagnostics,
    status: reports === 0 || unknown ? "unknown" : "missing",
  };
};
