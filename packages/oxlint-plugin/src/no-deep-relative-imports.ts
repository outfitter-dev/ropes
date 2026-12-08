import {
  normalizeOptionPath,
  normalizePosix,
  relativeToCwd,
  resolveRelative,
  visitModuleSpecifiers,
} from "./specifiers.ts";
import type { Rule } from "./types.ts";

interface DeepRelativeOptions {
  readonly maxParentDepth: number;
  readonly packageRoot?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseOptions = (raw: unknown): DeepRelativeOptions => {
  if (!isRecord(raw)) {
    return { maxParentDepth: 2 };
  }
  const depth =
    typeof raw.maxParentDepth === "number" &&
    Number.isInteger(raw.maxParentDepth) &&
    raw.maxParentDepth >= 0
      ? raw.maxParentDepth
      : 2;
  const packageRoot =
    typeof raw.packageRoot === "string" && raw.packageRoot.trim() !== ""
      ? normalizeOptionPath(raw.packageRoot)
      : undefined;
  return packageRoot === undefined
    ? { maxParentDepth: depth }
    : { maxParentDepth: depth, packageRoot };
};

const leadingParentCount = (specifier: string): number => {
  const normalized = normalizePosix(specifier);
  let count = 0;
  for (const segment of normalized.split("/")) {
    if (segment === "..") {
      count += 1;
    } else {
      break;
    }
  }
  return count;
};

/**
 * Forbids deeply nested relative traversals (`../../../...`) and relative
 * imports that escape a declared package root.
 */
export const noDeepRelativeImportsRule: Rule = {
  create(context) {
    const config = parseOptions(context.options[0]);
    const repoFile = relativeToCwd(context.filename, context.cwd);

    return visitModuleSpecifiers(({ node, specifier }) => {
      if (!specifier.startsWith(".")) {
        return;
      }
      if (config.packageRoot !== undefined) {
        const isRepoRoot = config.packageRoot === "";
        const prefix = isRepoRoot ? "" : `${config.packageRoot}/`;
        if (isRepoRoot || repoFile.startsWith(prefix)) {
          const resolved = resolveRelative(repoFile, specifier);
          const escapes =
            resolved !== null &&
            (isRepoRoot
              ? resolved === ".." || resolved.startsWith("../")
              : resolved !== config.packageRoot &&
                !resolved.startsWith(prefix));
          if (escapes) {
            context.report({
              data: { root: isRepoRoot ? "." : config.packageRoot, specifier },
              messageId: "escapesRoot",
              node,
            });
            return;
          }
        }
      }
      const depth = leadingParentCount(specifier);
      if (depth > config.maxParentDepth) {
        context.report({
          data: {
            depth: String(depth),
            max: String(config.maxParentDepth),
            specifier,
          },
          messageId: "tooDeep",
          node,
        });
      }
    });
  },
  meta: {
    docs: {
      description:
        "Disallow deep parent relative imports and relative imports that escape a package root.",
    },
    messages: {
      escapesRoot:
        'Relative import "{{specifier}}" escapes package root "{{root}}". Import across packages via declared package exports instead of relative paths.',
      tooDeep:
        'Relative import "{{specifier}}" climbs {{depth}} parent directories (max {{max}}). Import via a package entry point or move shared code closer.',
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          maxParentDepth: { minimum: 0, type: "integer" },
          packageRoot: { type: "string" },
        },
        type: "object",
      },
    ],
    type: "problem",
  },
};
