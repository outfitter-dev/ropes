import {
  calleeName,
  isCallExpression,
  isIdentifier,
  isMemberExpression,
  isTemplateLiteral,
  staticString,
  unwrapExpr,
} from "./ast-helpers.ts";
import { normalizeOptionPath, relativeToCwd } from "./specifiers.ts";
import type { AstNode, FunctionLikeNode, Rule } from "./types.ts";

const EQUALITY_OPS = new Set(["==", "===", "!=", "!=="]);
const PATH_MODULES = new Set([
  "node:path",
  "node:path/posix",
  "node:path/win32",
  "path",
]);

type BindingKind = "other" | "realpath" | "relative" | "resolve";

const parseAllowFiles = (options: readonly unknown[]): ReadonlySet<string> => {
  const [first] = options;
  if (
    typeof first === "object" &&
    first !== null &&
    "allowFiles" in first &&
    Array.isArray(first.allowFiles)
  ) {
    return new Set(
      first.allowFiles
        .filter((item): item is string => typeof item === "string")
        .map(normalizeOptionPath)
    );
  }
  return new Set();
};

const isNamedCall = (node: AstNode | undefined, name: string): boolean =>
  isCallExpression(node) && calleeName(node) === name;

const isPathSepExpr = (
  node: AstNode | null | undefined,
  sepNames: ReadonlySet<string>,
  pathNamespaces: ReadonlySet<string>
): boolean => {
  const expr = unwrapExpr(node);
  if (expr === undefined) {
    return false;
  }
  if (isIdentifier(expr)) {
    return sepNames.has(expr.name);
  }
  if (
    isMemberExpression(expr) &&
    expr.computed !== true &&
    isIdentifier(expr.property) &&
    expr.property.name === "sep"
  ) {
    const receiver = unwrapExpr(expr.object);
    return isIdentifier(receiver) && pathNamespaces.has(receiver.name);
  }
  return false;
};

const isParentPrefix = (
  node: AstNode | null | undefined,
  sepNames: ReadonlySet<string>,
  pathNamespaces: ReadonlySet<string>
): boolean => {
  const value = staticString(node);
  if (value === ".." || value === "../" || value === "..\\") {
    return true;
  }
  const expr = unwrapExpr(node);
  if (isTemplateLiteral(expr) && expr.expressions.length === 1) {
    const head = expr.quasis[0]?.value.cooked ?? "";
    const tail = expr.quasis[1]?.value.cooked ?? "";
    return (
      head === ".." &&
      tail === "" &&
      isPathSepExpr(expr.expressions[0], sepNames, pathNamespaces)
    );
  }
  return false;
};

const isSlashPrefixTemplate = (
  node: AstNode | null | undefined,
  sepNames: ReadonlySet<string>,
  pathNamespaces: ReadonlySet<string>
): boolean => {
  const expr = unwrapExpr(node);
  if (!isTemplateLiteral(expr)) {
    return false;
  }
  if (expr.expressions.length === 1) {
    const head = expr.quasis[0]?.value.cooked ?? "";
    const tail = expr.quasis[1]?.value.cooked ?? "";
    return head === "" && (tail === "/" || tail === "\\");
  }
  if (expr.expressions.length === 2) {
    const head = expr.quasis[0]?.value.cooked ?? "";
    const mid = expr.quasis[1]?.value.cooked ?? "";
    const tail = expr.quasis[2]?.value.cooked ?? "";
    return (
      head === "" &&
      mid === "" &&
      tail === "" &&
      isPathSepExpr(expr.expressions[1], sepNames, pathNamespaces)
    );
  }
  return false;
};

/**
 * Flags ad-hoc inline OS-path containment checks (`isAbsolute(relative(...))`,
 * `relative(...).startsWith("..")`, `relative(...) === ".."`, and
 * `realpath`/`resolve` slash-prefix comparisons) outside the repository's
 * centralized path containment helper.
 */
export const noInlinePathContainmentRule: Rule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    const allowFiles = parseAllowFiles(context.options);
    if (allowFiles.has(file)) {
      return {};
    }
    const scopes: Map<string, BindingKind>[] = [new Map<string, BindingKind>()];
    const sepNames = new Set<string>();
    const pathNamespaces = new Set<string>(["path"]);

    const lookupKind = (name: string): BindingKind | undefined => {
      for (let index = scopes.length - 1; index >= 0; index -= 1) {
        const scope = scopes[index];
        if (scope !== undefined && scope.has(name)) {
          return scope.get(name);
        }
      }
      return undefined;
    };

    const isDerivedFrom = (
      node: AstNode | null | undefined,
      kind: Exclude<BindingKind, "other">,
      followTransforms: boolean
    ): boolean => {
      const expr = unwrapExpr(node);
      if (expr === undefined) {
        return false;
      }
      if (isIdentifier(expr)) {
        return lookupKind(expr.name) === kind;
      }
      if (isNamedCall(expr, kind)) {
        return true;
      }
      if (!followTransforms || !isCallExpression(expr)) {
        return false;
      }
      const callee = unwrapExpr(expr.callee);
      if (
        isMemberExpression(callee) &&
        callee.computed !== true &&
        isIdentifier(callee.property) &&
        (callee.property.name === "replace" ||
          callee.property.name === "replaceAll")
      ) {
        return isDerivedFrom(callee.object, kind, true);
      }
      if (isIdentifier(callee) && expr.arguments?.length === 1) {
        return isDerivedFrom(expr.arguments[0], kind, true);
      }
      return false;
    };

    const pushBlock = () => {
      scopes.push(new Map());
    };
    const pushFn = (node: FunctionLikeNode) => {
      const scope = new Map<string, BindingKind>();
      for (const param of node.params ?? []) {
        if (isIdentifier(param)) {
          scope.set(param.name, "other");
        }
      }
      scopes.push(scope);
    };
    const popScope = () => {
      if (scopes.length > 1) {
        scopes.pop();
      }
    };

    return {
      ArrowFunctionExpression: pushFn,
      "ArrowFunctionExpression:exit": popScope,
      BinaryExpression(node) {
        if (node.operator === undefined || !EQUALITY_OPS.has(node.operator)) {
          return;
        }
        const leftRel = isDerivedFrom(node.left, "relative", true);
        const rightRel = isDerivedFrom(node.right, "relative", true);
        if (
          (leftRel && staticString(node.right) === "..") ||
          (rightRel && staticString(node.left) === "..")
        ) {
          context.report({ messageId: "relativeCheck", node });
        }
      },
      BlockStatement: pushBlock,
      "BlockStatement:exit": popScope,
      CallExpression(node) {
        if (
          isNamedCall(node, "isAbsolute") &&
          isDerivedFrom(node.arguments?.[0], "relative", true)
        ) {
          context.report({ messageId: "relativeCheck", node });
          return;
        }
        const callee = unwrapExpr(node.callee);
        if (
          !isMemberExpression(callee) ||
          callee.computed === true ||
          !isIdentifier(callee.property) ||
          callee.property.name !== "startsWith"
        ) {
          return;
        }
        const arg = node.arguments?.[0];
        if (
          isDerivedFrom(callee.object, "relative", true) &&
          isParentPrefix(arg, sepNames, pathNamespaces)
        ) {
          context.report({ messageId: "relativeCheck", node });
          return;
        }
        if (
          (isDerivedFrom(callee.object, "realpath", false) ||
            isDerivedFrom(callee.object, "resolve", false)) &&
          isSlashPrefixTemplate(arg, sepNames, pathNamespaces)
        ) {
          context.report({ messageId: "prefixCheck", node });
        }
      },
      FunctionDeclaration: pushFn,
      "FunctionDeclaration:exit": popScope,
      FunctionExpression: pushFn,
      "FunctionExpression:exit": popScope,
      ImportDeclaration(node) {
        const mod = staticString(node.source);
        if (mod === undefined || !PATH_MODULES.has(mod)) {
          return;
        }
        for (const spec of node.specifiers ?? []) {
          const local = spec.local?.name;
          if (local === undefined) {
            continue;
          }
          if (
            spec.type === "ImportDefaultSpecifier" ||
            spec.type === "ImportNamespaceSpecifier"
          ) {
            pathNamespaces.add(local);
          } else if (spec.imported?.name === "sep") {
            sepNames.add(local);
          }
        }
      },
      VariableDeclarator(node) {
        if (!isIdentifier(node.id)) {
          return;
        }
        const current = scopes.at(-1);
        if (current === undefined) {
          return;
        }
        if (node.init === null || node.init === undefined) {
          current.set(node.id.name, "other");
          return;
        }
        if (isDerivedFrom(node.init, "relative", true)) {
          current.set(node.id.name, "relative");
          return;
        }
        const init = unwrapExpr(node.init);
        if (isNamedCall(init, "realpath")) {
          current.set(node.id.name, "realpath");
          return;
        }
        if (isNamedCall(init, "resolve")) {
          current.set(node.id.name, "resolve");
          return;
        }
        current.set(node.id.name, "other");
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow ad-hoc inline path containment checks outside a centralized path helper.",
    },
    messages: {
      prefixCheck:
        "Avoid ad-hoc `realpath`/`resolve` slash-prefix containment checks; use the repository's centralized path containment helper.",
      relativeCheck:
        "Avoid ad-hoc `relative(...)` containment checks; use the repository's centralized path containment helper.",
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allowFiles: { items: { type: "string" }, type: "array" },
        },
        type: "object",
      },
    ],
    type: "problem",
  },
};
