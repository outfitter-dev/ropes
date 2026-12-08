import { normalizeOptionPath, relativeToCwd } from "./specifiers.ts";
import type { Rule } from "./types.ts";

const INDEX_FILE = /(?:^|\/)index\.[cm]?[jt]sx?$/u;
const ROOT_ENTRY = /^(?:(?:packages\/[^/]+\/)?src\/)?index\.[cm]?[jt]sx?$/u;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const allowedFiles = (raw: unknown): ReadonlySet<string> => {
  if (!isRecord(raw) || !Array.isArray(raw.allow)) {
    return new Set();
  }
  return new Set(
    raw.allow
      .filter((entry): entry is string => typeof entry === "string")
      .map(normalizeOptionPath)
  );
};

/**
 * Forbids nested barrel `index.*` files that re-export from other modules
 * (either directly via `export ... from` or indirectly via `import` + `export`),
 * while permitting top-level package entry points (`src/index.*`,
 * `packages/<pkg>/src/index.*`, or explicitly configured `allow` paths).
 */
export const noNestedBarrelRule: Rule = {
  create(context) {
    const repoFile = relativeToCwd(context.filename, context.cwd);
    if (!INDEX_FILE.test(repoFile) || ROOT_ENTRY.test(repoFile)) {
      return {};
    }
    const allowed = allowedFiles(context.options[0]);
    if (allowed.has(repoFile)) {
      return {};
    }
    const importedFrom = new Map<string, string>();
    return {
      ExportAllDeclaration(node) {
        context.report({
          data: { file: repoFile, specifier: node.source.value },
          messageId: "nestedBarrel",
          node: node.source,
        });
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null) {
          context.report({
            data: { file: repoFile, specifier: node.source.value },
            messageId: "nestedBarrel",
            node: node.source,
          });
          return;
        }
        for (const spec of node.specifiers ?? []) {
          const localName = spec.local?.name;
          const origin =
            localName === undefined ? undefined : importedFrom.get(localName);
          if (origin !== undefined) {
            context.report({
              data: { file: repoFile, specifier: origin },
              messageId: "nestedBarrel",
              node: spec,
            });
          }
        }
      },
      ImportDeclaration(node) {
        for (const spec of node.specifiers ?? []) {
          const localName = spec.local?.name;
          if (localName !== undefined) {
            importedFrom.set(localName, node.source.value);
          }
        }
      },
    };
  },
  meta: {
    docs: {
      description:
        "Disallow nested barrel index files that re-export other modules.",
    },
    messages: {
      nestedBarrel:
        'Nested barrel file "{{file}}" re-exports from "{{specifier}}". Import directly from the owning module instead of adding a nested index barrel.',
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allow: { items: { type: "string" }, type: "array" },
        },
        type: "object",
      },
    ],
    type: "suggestion",
  },
};
