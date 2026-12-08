// Prebuilt self-contained Ropes Oxlint plugin.
// Rebuilt from packages/oxlint-plugin/src/index.ts via `bun run build:oxlint-plugin`.
// packages/oxlint-plugin/src/specifiers.ts
const toPosix = (filePath) => filePath.replaceAll("\\", "/").replace(/\/+$/u, "");
const normalizeOptionPath = (filePath) => {
  const cleaned = toPosix(filePath).replace(/^(?:\.\/)+/u, "");
  return cleaned === "." ? "" : cleaned;
};
const normalizePosix = (raw) => {
  const parts = [];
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
const relativeToCwd = (filename, cwd) => {
  const file = toPosix(filename);
  const base = toPosix(cwd);
  if (base !== "" && file.startsWith(`${base}/`)) {
    return file.slice(base.length + 1);
  }
  return file.replace(/^\.\//u, "");
};
const resolveRelative = (fromFile, specifier) => {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const slash = fromFile.lastIndexOf("/");
  const dir = slash === -1 ? "" : fromFile.slice(0, slash);
  const combined = dir === "" ? specifier : `${dir}/${specifier}`;
  return normalizePosix(combined);
};
const isLiteral = (node) => node.type === "Literal" && ("value" in node);
const isTemplateLiteral = (node) => node.type === "TemplateLiteral" && ("expressions" in node) && ("quasis" in node);
const staticString = (node) => {
  if (node === null || node === undefined) {
    return null;
  }
  if (isLiteral(node) && typeof node.value === "string") {
    return node.value;
  }
  if (isTemplateLiteral(node) && node.expressions.length === 0 && node.quasis.length === 1) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
};
const isLiteralTypeNode = (node) => node.type === "TSLiteralType" && ("literal" in node);
const importTypeTarget = (node) => {
  const candidate = node.source ?? node.argument ?? node.parameter;
  if (candidate !== undefined && isLiteralTypeNode(candidate)) {
    return candidate.literal;
  }
  return candidate;
};
const visitModuleSpecifiers = (onSpecifier) => ({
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
  }
});

// packages/oxlint-plugin/src/layer-boundaries.ts
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const stringArray = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
const parseOptions = (raw) => {
  if (!isRecord(raw) || typeof raw.root !== "string" || !isRecord(raw.layers)) {
    return null;
  }
  const layers = {};
  for (const [name, allowed] of Object.entries(raw.layers)) {
    layers[name] = stringArray(allowed);
  }
  const isolated = [];
  if (Array.isArray(raw.isolated)) {
    for (const entry of raw.isolated) {
      if (isRecord(entry) && typeof entry.dir === "string") {
        isolated.push({
          allowFrom: stringArray(entry.allowFrom).map(normalizeOptionPath),
          dir: normalizeOptionPath(entry.dir)
        });
      }
    }
  }
  return { isolated, layers, root: normalizeOptionPath(raw.root) };
};
const stripPrefix = (file, root) => {
  if (root === "" || root === ".") {
    return file;
  }
  const prefix = `${root}/`;
  return file.startsWith(prefix) ? file.slice(prefix.length) : null;
};
const topSegment = (rel) => {
  const slash = rel.indexOf("/");
  return slash === -1 ? undefined : rel.slice(0, slash);
};
const targetLayerOf = (rel, knownLayers) => {
  const segment = topSegment(rel);
  if (segment !== undefined) {
    return segment;
  }
  return knownLayers.has(rel) ? rel : undefined;
};
const isolatedSubfolder = (rel, dir) => {
  const prefix = `${dir}/`;
  if (!rel.startsWith(prefix)) {
    return;
  }
  const rest = rel.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash !== -1) {
    return `${dir}/${rest.slice(0, slash)}`;
  }
  return rest !== "" && !rest.includes(".") ? `${dir}/${rest}` : undefined;
};
const layerBoundariesRule = {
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
      ...Object.values(config.layers).flat()
    ]);
    const fromLayer = topSegment(localFile);
    const allowedLayers = fromLayer === undefined ? undefined : config.layers[fromLayer];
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
              toLayer
            },
            messageId: "forbiddenLayer",
            node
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
              allowFrom: iso.allowFrom.length > 0 ? iso.allowFrom.join(", ") : `inside ${targetFolder}/`,
              folder: targetFolder,
              fromFile: localFile,
              specifier
            },
            messageId: "isolatedFolder",
            node
          });
          return;
        }
      }
    });
  },
  meta: {
    docs: {
      description: "Enforce directional layer boundaries and isolated sibling folders on relative imports."
    },
    messages: {
      forbiddenLayer: 'Layer "{{fromLayer}}" cannot import from layer "{{toLayer}}" via "{{specifier}}". Allowed layers: {{allowed}}. Move shared contracts to a lower allowed layer or route through an allowed boundary.',
      isolatedFolder: '"{{fromFile}}" cannot import inside isolated folder "{{folder}}" via "{{specifier}}". Import through {{allowFrom}} or move shared code outside the isolated folder.'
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
                dir: { type: "string" }
              },
              required: ["dir"],
              type: "object"
            },
            type: "array"
          },
          layers: {
            additionalProperties: { items: { type: "string" }, type: "array" },
            type: "object"
          },
          root: { type: "string" }
        },
        required: ["root", "layers"],
        type: "object"
      }
    ],
    type: "problem"
  }
};

// packages/oxlint-plugin/src/no-deep-relative-imports.ts
const isRecord2 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const parseOptions2 = (raw) => {
  if (!isRecord2(raw)) {
    return { maxParentDepth: 2 };
  }
  const depth = typeof raw.maxParentDepth === "number" && Number.isInteger(raw.maxParentDepth) && raw.maxParentDepth >= 0 ? raw.maxParentDepth : 2;
  const packageRoot = typeof raw.packageRoot === "string" && raw.packageRoot.trim() !== "" ? normalizeOptionPath(raw.packageRoot) : undefined;
  return packageRoot === undefined ? { maxParentDepth: depth } : { maxParentDepth: depth, packageRoot };
};
const leadingParentCount = (specifier) => {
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
const noDeepRelativeImportsRule = {
  create(context) {
    const config = parseOptions2(context.options[0]);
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
          const escapes = resolved !== null && (isRepoRoot ? resolved === ".." || resolved.startsWith("../") : resolved !== config.packageRoot && !resolved.startsWith(prefix));
          if (escapes) {
            context.report({
              data: { root: isRepoRoot ? "." : config.packageRoot, specifier },
              messageId: "escapesRoot",
              node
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
            specifier
          },
          messageId: "tooDeep",
          node
        });
      }
    });
  },
  meta: {
    docs: {
      description: "Disallow deep parent relative imports and relative imports that escape a package root."
    },
    messages: {
      escapesRoot: 'Relative import "{{specifier}}" escapes package root "{{root}}". Import across packages via declared package exports instead of relative paths.',
      tooDeep: 'Relative import "{{specifier}}" climbs {{depth}} parent directories (max {{max}}). Import via a package entry point or move shared code closer.'
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          maxParentDepth: { minimum: 0, type: "integer" },
          packageRoot: { type: "string" }
        },
        type: "object"
      }
    ],
    type: "problem"
  }
};

// packages/oxlint-plugin/src/no-nested-barrel.ts
const INDEX_FILE = /(?:^|\/)index\.[cm]?[jt]sx?$/u;
const ROOT_ENTRY = /^(?:(?:packages\/[^/]+\/)?src\/)?index\.[cm]?[jt]sx?$/u;
const isRecord3 = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const allowedFiles = (raw) => {
  if (!isRecord3(raw) || !Array.isArray(raw.allow)) {
    return new Set;
  }
  return new Set(raw.allow.filter((entry) => typeof entry === "string").map(normalizeOptionPath));
};
const noNestedBarrelRule = {
  create(context) {
    const repoFile = relativeToCwd(context.filename, context.cwd);
    if (!INDEX_FILE.test(repoFile) || ROOT_ENTRY.test(repoFile)) {
      return {};
    }
    const allowed = allowedFiles(context.options[0]);
    if (allowed.has(repoFile)) {
      return {};
    }
    const importedFrom = new Map;
    return {
      ExportAllDeclaration(node) {
        context.report({
          data: { file: repoFile, specifier: node.source.value },
          messageId: "nestedBarrel",
          node: node.source
        });
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null) {
          context.report({
            data: { file: repoFile, specifier: node.source.value },
            messageId: "nestedBarrel",
            node: node.source
          });
          return;
        }
        for (const spec of node.specifiers ?? []) {
          const localName = spec.local?.name;
          const origin = localName === undefined ? undefined : importedFrom.get(localName);
          if (origin !== undefined) {
            context.report({
              data: { file: repoFile, specifier: origin },
              messageId: "nestedBarrel",
              node: spec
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
      }
    };
  },
  meta: {
    docs: {
      description: "Disallow nested barrel index files that re-export other modules."
    },
    messages: {
      nestedBarrel: 'Nested barrel file "{{file}}" re-exports from "{{specifier}}". Import directly from the owning module instead of adding a nested index barrel.'
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allow: { items: { type: "string" }, type: "array" }
        },
        type: "object"
      }
    ],
    type: "suggestion"
  }
};

// packages/oxlint-plugin/src/index.ts
const ropesPlugin = {
  meta: {
    name: "ropes"
  },
  rules: {
    "layer-boundaries": layerBoundariesRule,
    "no-deep-relative-imports": noDeepRelativeImportsRule,
    "no-nested-barrel": noNestedBarrelRule
  }
};
const src_default = ropesPlugin;
export {
  src_default as default,
  ropesPlugin
};
