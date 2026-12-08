import {
  normalizeOptionPath,
  relativeToCwd,
  resolveRelative,
  visitModuleSpecifiers,
} from "./specifiers.ts";
import type { Rule } from "./types.ts";

interface IsolatedConfig {
  readonly allowFrom: readonly string[];
  readonly dir: string;
}

interface LayerBoundariesOptions {
  readonly isolated: readonly IsolatedConfig[];
  readonly layers: Readonly<Record<string, readonly string[]>>;
  readonly root: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringArray = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

const parseOptions = (raw: unknown): LayerBoundariesOptions | null => {
  if (!isRecord(raw) || typeof raw.root !== "string" || !isRecord(raw.layers)) {
    return null;
  }
  const layers: Record<string, readonly string[]> = {};
  for (const [name, allowed] of Object.entries(raw.layers)) {
    layers[name] = stringArray(allowed);
  }
  const isolated: IsolatedConfig[] = [];
  if (Array.isArray(raw.isolated)) {
    for (const entry of raw.isolated) {
      if (isRecord(entry) && typeof entry.dir === "string") {
        isolated.push({
          allowFrom: stringArray(entry.allowFrom).map(normalizeOptionPath),
          dir: normalizeOptionPath(entry.dir),
        });
      }
    }
  }
  return { isolated, layers, root: normalizeOptionPath(raw.root) };
};

const stripPrefix = (file: string, root: string): string | null => {
  if (root === "" || root === ".") {
    return file;
  }
  const prefix = `${root}/`;
  return file.startsWith(prefix) ? file.slice(prefix.length) : null;
};

const topSegment = (rel: string): string | undefined => {
  const slash = rel.indexOf("/");
  return slash === -1 ? undefined : rel.slice(0, slash);
};

const targetLayerOf = (
  rel: string,
  knownLayers: ReadonlySet<string>
): string | undefined => {
  const segment = topSegment(rel);
  if (segment !== undefined) {
    return segment;
  }
  return knownLayers.has(rel) ? rel : undefined;
};

const isolatedSubfolder = (rel: string, dir: string): string | undefined => {
  const prefix = `${dir}/`;
  if (!rel.startsWith(prefix)) {
    return undefined;
  }
  const rest = rel.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash !== -1) {
    return `${dir}/${rest.slice(0, slash)}`;
  }
  return rest !== "" && !rest.includes(".") ? `${dir}/${rest}` : undefined;
};

/**
 * Enforces directional layer imports and isolated sibling folders using lexical
 * POSIX path resolution across static, type-only, dynamic, and re-export forms.
 */
export const layerBoundariesRule: Rule = {
  create(context) {
    const config = parseOptions(context.options[0]);
    if (config === null) {
      return {};
    }
    const repoFile = relativeToCwd(context.filename, context.cwd);
    const localFile = stripPrefix(repoFile, config.root);
    if (localFile === null) {
      return {};
    }
    const knownLayers = new Set([
      ...Object.keys(config.layers),
      ...Object.values(config.layers).flat(),
    ]);
    const fromLayer = topSegment(localFile);
    const allowedLayers =
      fromLayer === undefined ? undefined : config.layers[fromLayer];

    return visitModuleSpecifiers(({ node, specifier }) => {
      const resolved = resolveRelative(localFile, specifier);
      if (resolved === null || resolved.startsWith("..")) {
        return;
      }
      if (fromLayer !== undefined && allowedLayers !== undefined) {
        const toLayer = targetLayerOf(resolved, knownLayers);
        if (toLayer !== undefined && !allowedLayers.includes(toLayer)) {
          context.report({
            data: {
              allowed: allowedLayers.join(", ") || "(none)",
              fromLayer,
              specifier,
              toLayer,
            },
            messageId: "forbiddenLayer",
            node,
          });
          return;
        }
      }
      for (const iso of config.isolated) {
        const targetFolder = isolatedSubfolder(resolved, iso.dir);
        if (targetFolder === undefined) {
          continue;
        }
        const sameFolder = localFile.startsWith(`${targetFolder}/`);
        const permitted = iso.allowFrom.includes(localFile);
        if (!sameFolder && !permitted) {
          context.report({
            data: {
              allowFrom:
                iso.allowFrom.length > 0
                  ? iso.allowFrom.join(", ")
                  : `inside ${targetFolder}/`,
              folder: targetFolder,
              fromFile: localFile,
              specifier,
            },
            messageId: "isolatedFolder",
            node,
          });
          return;
        }
      }
    });
  },
  meta: {
    docs: {
      description:
        "Enforce directional layer boundaries and isolated sibling folders on relative imports.",
    },
    messages: {
      forbiddenLayer:
        'Layer "{{fromLayer}}" cannot import from layer "{{toLayer}}" via "{{specifier}}". Allowed layers: {{allowed}}. Move shared contracts to a lower allowed layer or route through an allowed boundary.',
      isolatedFolder:
        '"{{fromFile}}" cannot import inside isolated folder "{{folder}}" via "{{specifier}}". Import through {{allowFrom}} or move shared code outside the isolated folder.',
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          isolated: {
            items: {
              additionalProperties: false,
              properties: {
                allowFrom: { items: { type: "string" }, type: "array" },
                dir: { type: "string" },
              },
              required: ["dir"],
              type: "object",
            },
            type: "array",
          },
          layers: {
            additionalProperties: { items: { type: "string" }, type: "array" },
            type: "object",
          },
          root: { type: "string" },
        },
        required: ["root", "layers"],
        type: "object",
      },
    ],
    type: "problem",
  },
};
