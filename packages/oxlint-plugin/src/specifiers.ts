import type {
  AstNode,
  LiteralNode,
  TemplateLiteralNode,
  VisitorObject,
} from "./types.ts";

export interface SpecifierSite {
  readonly node: AstNode;
  readonly specifier: string;
}

/** Converts OS separators to POSIX slashes and strips trailing slashes. */
export const toPosix = (filePath: string): string =>
  filePath.replaceAll("\\", "/").replace(/\/+$/u, "");

/** Normalizes a repo-relative option path, stripping leading `./` and turning `.` into `""`. */
export const normalizeOptionPath = (filePath: string): string => {
  const cleaned = toPosix(filePath).replace(/^(?:\.\/)+/u, "");
  return cleaned === "." ? "" : cleaned;
};

/** Normalizes a POSIX relative path without relying on Node built-ins. */
export const normalizePosix = (raw: string): string => {
  const parts: string[] = [];
  for (const part of raw.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      if (parts.length > 0 && parts.at(-1) !== "..") {
        parts.pop();
      } else {
        parts.push("..");
      }
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
};

/** Computes a cwd-relative POSIX path from an absolute or relative filename. */
export const relativeToCwd = (filename: string, cwd: string): string => {
  const file = toPosix(filename);
  const base = toPosix(cwd);
  if (base !== "" && file.startsWith(`${base}/`)) {
    return file.slice(base.length + 1);
  }
  return file.replace(/^\.\//u, "");
};

/** Resolves a relative specifier from a POSIX repo-relative file path. */
export const resolveRelative = (
  fromFile: string,
  specifier: string
): string | null => {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const slash = fromFile.lastIndexOf("/");
  const dir = slash === -1 ? "" : fromFile.slice(0, slash);
  const combined = dir === "" ? specifier : `${dir}/${specifier}`;
  return normalizePosix(combined);
};

const isLiteral = (node: AstNode): node is LiteralNode =>
  node.type === "Literal" && "value" in node;

const isTemplateLiteral = (node: AstNode): node is TemplateLiteralNode =>
  node.type === "TemplateLiteral" && "expressions" in node && "quasis" in node;

const staticString = (node: AstNode | null | undefined): string | null => {
  if (node === null || node === undefined) {
    return null;
  }
  if (isLiteral(node) && typeof node.value === "string") {
    return node.value;
  }
  if (
    isTemplateLiteral(node) &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
};

const isLiteralTypeNode = (
  node: AstNode
): node is AstNode & { readonly literal?: AstNode } =>
  node.type === "TSLiteralType" && "literal" in node;

const importTypeTarget = (node: {
  readonly argument?: AstNode;
  readonly parameter?: AstNode;
  readonly source?: AstNode;
}): AstNode | undefined => {
  const candidate = node.source ?? node.argument ?? node.parameter;
  if (candidate !== undefined && isLiteralTypeNode(candidate)) {
    return candidate.literal;
  }
  return candidate;
};

/**
 * Visits static imports, type-only imports, dynamic imports with static string
 * specifiers, TS import types, TS import-equals, and named/star re-exports.
 */
export const visitModuleSpecifiers = (
  onSpecifier: (site: SpecifierSite) => void
): VisitorObject => ({
  ExportAllDeclaration(node) {
    onSpecifier({ node: node.source, specifier: node.source.value });
  },
  ExportNamedDeclaration(node) {
    if (node.source !== null) {
      onSpecifier({ node: node.source, specifier: node.source.value });
    }
  },
  ImportDeclaration(node) {
    onSpecifier({ node: node.source, specifier: node.source.value });
  },
  ImportExpression(node) {
    const value = staticString(node.source);
    if (value !== null) {
      onSpecifier({ node: node.source, specifier: value });
    }
  },
  TSImportEqualsDeclaration(node) {
    const expr = node.moduleReference?.expression;
    const value = staticString(expr);
    if (expr !== undefined && value !== null) {
      onSpecifier({ node: expr, specifier: value });
    }
  },
  TSImportType(node) {
    const target = importTypeTarget(node);
    const value = staticString(target);
    if (target !== undefined && value !== null) {
      onSpecifier({ node: target, specifier: value });
    }
  },
});
