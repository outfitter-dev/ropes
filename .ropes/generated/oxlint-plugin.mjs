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

// packages/oxlint-plugin/src/ast-helpers.ts
const isIdentifier = (node) => node?.type === "Identifier";
const isLiteral2 = (node) => node?.type === "Literal";
const isTemplateLiteral2 = (node) => node?.type === "TemplateLiteral";
const isCallExpression = (node) => node?.type === "CallExpression";
const isNewExpression = (node) => node?.type === "NewExpression";
const isMemberExpression = (node) => node?.type === "MemberExpression";
const isArrayExpression = (node) => node?.type === "ArrayExpression";
const isObjectExpression = (node) => node?.type === "ObjectExpression";
const isProperty = (node) => node?.type === "Property";
const isSpreadElement = (node) => node?.type === "SpreadElement";
const isFunctionLike = (node) => node?.type === "ArrowFunctionExpression" || node?.type === "FunctionExpression" || node?.type === "FunctionDeclaration";
const isClassLike = (node) => node?.type === "ClassDeclaration" || node?.type === "ClassExpression";
const hasExpression = (node) => ("expression" in node);
const hasArgument = (node) => ("argument" in node);
const unwrapExpr = (node) => {
  let current = node ?? undefined;
  while (current !== undefined) {
    if (current.type === "AwaitExpression" && hasArgument(current) && current.argument !== undefined) {
      current = current.argument;
      continue;
    }
    if ((current.type === "TSAsExpression" || current.type === "TSSatisfiesExpression" || current.type === "TSTypeAssertion" || current.type === "TSNonNullExpression" || current.type === "ChainExpression" || current.type === "ParenthesizedExpression") && hasExpression(current) && current.expression !== undefined) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
};
const staticString2 = (node) => {
  const expr = unwrapExpr(node);
  if (isLiteral2(expr) && typeof expr.value === "string") {
    return expr.value;
  }
  if (isTemplateLiteral2(expr) && expr.expressions.length === 0 && expr.quasis.length === 1) {
    return expr.quasis[0]?.value.cooked ?? undefined;
  }
  return;
};
const calleeName = (node) => {
  const callee = unwrapExpr(node.callee);
  if (isIdentifier(callee)) {
    return callee.name;
  }
  if (isMemberExpression(callee) && callee.computed !== true) {
    return isIdentifier(callee.property) ? callee.property.name : undefined;
  }
  return;
};
const propertyName = (prop) => {
  if (prop.computed !== true && isIdentifier(prop.key)) {
    return prop.key.name;
  }
  return staticString2(prop.key);
};

// packages/oxlint-plugin/src/no-inline-path-containment.ts
const EQUALITY_OPS = new Set(["==", "===", "!=", "!=="]);
const PATH_MODULES = new Set([
  "node:path",
  "node:path/posix",
  "node:path/win32",
  "path"
]);
const parseAllowFiles = (options) => {
  const [first] = options;
  if (typeof first === "object" && first !== null && "allowFiles" in first && Array.isArray(first.allowFiles)) {
    return new Set(first.allowFiles.filter((item) => typeof item === "string").map(normalizeOptionPath));
  }
  return new Set;
};
const isNamedCall = (node, name) => isCallExpression(node) && calleeName(node) === name;
const isPathSepExpr = (node, sepNames, pathNamespaces) => {
  const expr = unwrapExpr(node);
  if (expr === undefined) {
    return false;
  }
  if (isIdentifier(expr)) {
    return sepNames.has(expr.name);
  }
  if (isMemberExpression(expr) && expr.computed !== true && isIdentifier(expr.property) && expr.property.name === "sep") {
    const receiver = unwrapExpr(expr.object);
    return isIdentifier(receiver) && pathNamespaces.has(receiver.name);
  }
  return false;
};
const isParentPrefix = (node, sepNames, pathNamespaces) => {
  const value = staticString2(node);
  if (value === ".." || value === "../" || value === "..\\") {
    return true;
  }
  const expr = unwrapExpr(node);
  if (isTemplateLiteral2(expr) && expr.expressions.length === 1) {
    const head = expr.quasis[0]?.value.cooked ?? "";
    const tail = expr.quasis[1]?.value.cooked ?? "";
    return head === ".." && tail === "" && isPathSepExpr(expr.expressions[0], sepNames, pathNamespaces);
  }
  return false;
};
const isSlashPrefixTemplate = (node, sepNames, pathNamespaces) => {
  const expr = unwrapExpr(node);
  if (!isTemplateLiteral2(expr)) {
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
    return head === "" && mid === "" && tail === "" && isPathSepExpr(expr.expressions[1], sepNames, pathNamespaces);
  }
  return false;
};
const noInlinePathContainmentRule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    const allowFiles = parseAllowFiles(context.options);
    if (allowFiles.has(file)) {
      return {};
    }
    const scopes = [new Map];
    const sepNames = new Set;
    const pathNamespaces = new Set(["path"]);
    const lookupKind = (name) => {
      for (let index = scopes.length - 1;index >= 0; index -= 1) {
        const scope = scopes[index];
        if (scope !== undefined && scope.has(name)) {
          return scope.get(name);
        }
      }
      return;
    };
    const isDerivedFrom = (node, kind, followTransforms) => {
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
      if (isMemberExpression(callee) && callee.computed !== true && isIdentifier(callee.property) && (callee.property.name === "replace" || callee.property.name === "replaceAll")) {
        return isDerivedFrom(callee.object, kind, true);
      }
      if (isIdentifier(callee) && expr.arguments?.length === 1) {
        return isDerivedFrom(expr.arguments[0], kind, true);
      }
      return false;
    };
    const pushBlock = () => {
      scopes.push(new Map);
    };
    const pushFn = (node) => {
      const scope = new Map;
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
        if (leftRel && staticString2(node.right) === ".." || rightRel && staticString2(node.left) === "..") {
          context.report({ messageId: "relativeCheck", node });
        }
      },
      BlockStatement: pushBlock,
      "BlockStatement:exit": popScope,
      CallExpression(node) {
        if (isNamedCall(node, "isAbsolute") && isDerivedFrom(node.arguments?.[0], "relative", true)) {
          context.report({ messageId: "relativeCheck", node });
          return;
        }
        const callee = unwrapExpr(node.callee);
        if (!isMemberExpression(callee) || callee.computed === true || !isIdentifier(callee.property) || callee.property.name !== "startsWith") {
          return;
        }
        const arg = node.arguments?.[0];
        if (isDerivedFrom(callee.object, "relative", true) && isParentPrefix(arg, sepNames, pathNamespaces)) {
          context.report({ messageId: "relativeCheck", node });
          return;
        }
        if ((isDerivedFrom(callee.object, "realpath", false) || isDerivedFrom(callee.object, "resolve", false)) && isSlashPrefixTemplate(arg, sepNames, pathNamespaces)) {
          context.report({ messageId: "prefixCheck", node });
        }
      },
      FunctionDeclaration: pushFn,
      "FunctionDeclaration:exit": popScope,
      FunctionExpression: pushFn,
      "FunctionExpression:exit": popScope,
      ImportDeclaration(node) {
        const mod = staticString2(node.source);
        if (mod === undefined || !PATH_MODULES.has(mod)) {
          return;
        }
        for (const spec of node.specifiers ?? []) {
          const local = spec.local?.name;
          if (local === undefined) {
            continue;
          }
          if (spec.type === "ImportDefaultSpecifier" || spec.type === "ImportNamespaceSpecifier") {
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
      }
    };
  },
  meta: {
    docs: {
      description: "Disallow ad-hoc inline path containment checks outside a centralized path helper."
    },
    messages: {
      prefixCheck: "Avoid ad-hoc `realpath`/`resolve` slash-prefix containment checks; use the repository's centralized path containment helper.",
      relativeCheck: "Avoid ad-hoc `relative(...)` containment checks; use the repository's centralized path containment helper."
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allowFiles: { items: { type: "string" }, type: "array" }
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

// packages/oxlint-plugin/src/bindings.ts
const bindingOf = (source, node) => {
  let scope = source.getScope(node);
  while (scope !== null) {
    const binding = scope.set.get(node.name);
    if (binding !== undefined) {
      return binding;
    }
    scope = scope.upper;
  }
  return;
};

// packages/oxlint-plugin/src/module-reference.ts
const requiredModule = (source, input) => {
  const node = unwrapExpr(input);
  if (!isCallExpression(node) || !isIdentifier(node.callee) || node.callee.name !== "require" || bindingOf(source, node.callee)?.defs[0] !== undefined) {
    return;
  }
  return staticString2(node.arguments?.[0]);
};
const isObjectPattern = (node) => node?.type === "ObjectPattern";
const selectedMember = (pattern, name) => {
  if (!isObjectPattern(pattern)) {
    return;
  }
  for (const prop of pattern.properties ?? []) {
    if (isProperty(prop) && isIdentifier(prop.value) && prop.value.name === name) {
      return propertyName(prop);
    }
  }
  return;
};
const importReference = (def) => {
  if ("moduleReference" in def.node) {
    const mod = staticString2(def.node.moduleReference?.expression);
    return mod === undefined ? undefined : { module: mod };
  }
  if (!("source" in def.parent)) {
    return;
  }
  const mod = staticString2(def.parent.source);
  if (mod === undefined) {
    return;
  }
  if (def.node.type === "ImportDefaultSpecifier") {
    return { member: "default", module: mod };
  }
  if ("imported" in def.node && def.node.imported !== undefined) {
    return { member: def.node.imported.name, module: mod };
  }
  return { module: mod };
};
const moduleReference = (source, node) => {
  if (!isIdentifier(node)) {
    const mod = requiredModule(source, node);
    return mod === undefined ? undefined : { module: mod };
  }
  const binding = bindingOf(source, node);
  const def = binding?.defs[0];
  if (def?.type === "ImportBinding") {
    return importReference(def);
  }
  if (def?.type !== "Variable" || binding?.defs.length !== 1 || binding.references.some((r) => r.isWrite() && r.init !== true)) {
    return;
  }
  const mod = requiredModule(source, def.node.init);
  const member = selectedMember(def.node.id, node.name);
  return mod === undefined || member === undefined ? undefined : { member, module: mod };
};

// packages/oxlint-plugin/src/process-conditions.ts
const isNode = (value) => typeof value === "object" && value !== null && ("type" in value) && typeof value.type === "string";
const valueAt = (site, input) => {
  let node = unwrapExpr(input);
  const seen = new Set;
  while (isIdentifier(node)) {
    const binding = bindingOf(site.source, node);
    if (!binding || binding.defs.length === 0) {
      return node;
    }
    if (seen.has(binding) || binding.references.some((r) => r.isWrite() && r.init !== true)) {
      return;
    }
    seen.add(binding);
    const definitions = binding.defs.filter((d) => d.type !== "FunctionName" || d.node.type !== "TSDeclareFunction");
    const [definition] = definitions;
    if (definitions.length !== 1) {
      return;
    }
    if (definition?.type === "Parameter") {
      return site.parameters.get(binding);
    }
    if (definition?.type === "ImportBinding") {
      return node;
    }
    if (definition?.type === "FunctionName" || definition?.type === "ClassName") {
      return definition.node;
    }
    if (definition?.type !== "Variable") {
      return;
    }
    if (!isIdentifier(definition.node.id)) {
      return node;
    }
    node = unwrapExpr(definition.node.init);
  }
  return node;
};
const shortCircuits = (operator, value) => {
  const truthy = Boolean(value);
  if (operator === "&&") {
    return !truthy;
  }
  if (operator === "||") {
    return truthy;
  }
  return value !== undefined && value !== null;
};
const isSelector = (value) => value?.type === "ConditionalExpression" || value?.type === "LogicalExpression";
const selectedValue = (site, input) => {
  let value = valueAt(site, input);
  const results = new Map;
  const stack = [];
  while (true) {
    if (isSelector(value)) {
      if (!results.has(value)) {
        results.set(value, undefined);
        stack.push({ selected: false, selector: value });
        value = valueAt(site, value.type === "ConditionalExpression" ? value.test : value.left);
        continue;
      }
      value = results.get(value);
    }
    const frame = stack.pop();
    if (!frame) {
      return value;
    }
    const { selector } = frame;
    if (frame.selected) {
      results.set(selector, value);
      continue;
    }
    if (value !== null && !isLiteral2(value)) {
      return;
    }
    stack.push({ selected: true, selector });
    if (selector.type === "ConditionalExpression") {
      const truthy = Boolean(value?.value);
      value = valueAt(site, truthy ? selector.consequent : selector.alternate);
    } else if (!shortCircuits(selector.operator, value?.value)) {
      value = valueAt(site, selector.right);
    }
  }
};
const knownCondition = (site, node) => {
  const value = selectedValue(site, node);
  return value === null || isLiteral2(value) ? Boolean(value?.value) : undefined;
};
const conditionalChildren = (site, node) => {
  if ((node.type === "IfStatement" || node.type === "ConditionalExpression") && "test" in node && isNode(node.test) && "consequent" in node && "alternate" in node) {
    const truthy = knownCondition(site, node.test);
    if (truthy !== undefined) {
      const branch = truthy ? node.consequent : node.alternate;
      return isNode(branch) ? [node.test, branch] : [node.test];
    }
  }
  if (node.type === "LogicalExpression" && "left" in node && isNode(node.left) && "operator" in node) {
    const left = selectedValue(site, node.left);
    if ((left === null || isLiteral2(left)) && "right" in node && isNode(node.right)) {
      return shortCircuits(node.operator, left?.value) ? [node.left] : [node.left, node.right];
    }
  }
  return;
};

// packages/oxlint-plugin/src/process-callbacks.ts
const testModules = new Set([
  "bun:test",
  "vitest",
  "@jest/globals",
  "expect",
  "@playwright/test"
]);
const isRuntimeName = (site, input, name) => {
  const node = selectedValue(site, input);
  if (!node) {
    return false;
  }
  if (isIdentifier(node) && bindingOf(site.source, node)?.defs[0] === undefined) {
    return node.name === name;
  }
  const ref = moduleReference(site.source, node);
  if (!ref) {
    return false;
  }
  if (name === "process") {
    return (ref.module === "node:process" || ref.module === "process") && (ref.member === undefined || ref.member === "default");
  }
  return testModules.has(ref.module) && (ref.member === "expect" || ref.module === "expect" && (ref.member === "default" || ref.member === undefined));
};
const isUndefined = (site, input) => {
  const value = selectedValue(site, input);
  return value === null || isIdentifier(value) && value.name === "undefined" && bindingOf(site.source, value)?.defs[0] === undefined || value?.type === "UnaryExpression" && "operator" in value && value.operator === "void";
};
const capturedParameters = (site, fn) => {
  const parameters = new Map;
  for (const [binding, value] of site.parameters) {
    const [def] = binding.defs;
    if (def?.type === "Parameter" && def.node.range[0] < fn.range[0] && def.node.range[1] >= fn.range[1]) {
      parameters.set(binding, value);
    }
  }
  return parameters;
};
const bindCall = (site, fn, args) => {
  const parameters = capturedParameters(site, fn);
  const local = { parameters, source: site.source };
  const defaults = [];
  for (const [index, param] of (fn.params ?? []).entries()) {
    const arg = args[index];
    if (isSpreadElement(arg)) {
      break;
    }
    let name = param;
    let supplied = arg;
    if (param.type === "AssignmentPattern" && "left" in param && isNode(param.left) && "right" in param && isNode(param.right)) {
      name = param.left;
      if (arg === undefined || isUndefined(site, arg)) {
        defaults.push(param.right);
        supplied = param.right;
      }
    }
    if (isIdentifier(name)) {
      const binding = bindingOf(site.source, name);
      const value = supplied === undefined ? null : selectedValue(supplied === arg ? site : local, supplied);
      if (binding && value !== undefined) {
        parameters.set(binding, value);
      }
    }
  }
  return { defaults, local };
};
const isBlock = (node) => node?.type === "BlockStatement";

// packages/oxlint-plugin/src/process-traversal.ts
const childrenOf = (node) => {
  const children = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }
    if (Array.isArray(value)) {
      for (const child of value) {
        if (isNode(child)) {
          children.push(child);
        }
      }
    } else if (isNode(value)) {
      children.push(value);
    }
  }
  return children;
};
const terminators = new Set([
  "BreakStatement",
  "ContinueStatement",
  "ReturnStatement",
  "ThrowStatement"
]);
const evaluatedChildren = (site, node) => {
  if (isBlock(node)) {
    const last = node.body.findIndex((step) => terminators.has(step.type));
    return node.body.slice(0, last === -1 ? undefined : last + 1);
  }
  if ((node.type === "WhileStatement" || node.type === "ForStatement") && "test" in node && isNode(node.test) && knownCondition(site, node.test) === false) {
    return "init" in node && isNode(node.init) ? [node.init, node.test] : [node.test];
  }
  return conditionalChildren(site, node) ?? childrenOf(node);
};
const callHistory = () => {
  const visited = new Map;
  const active = new Map;
  return {
    enter(fn, site, defaults) {
      const inputs = defaults.map((node) => `default:${node.range[0]}`);
      for (const [binding, value] of site.parameters) {
        const [def] = binding.defs;
        if (def?.type === "Parameter") {
          inputs.push(`${def.name.range[0]}=${value?.range[0] ?? "omitted"}`);
        }
      }
      const tuple = `call:${inputs.join(",")}`;
      const known = visited.get(fn) ?? new Set;
      const depth = active.get(fn) ?? 0;
      if (known.has(tuple) || depth > 0 && inputs.every((input) => known.has(input))) {
        return false;
      }
      known.add(tuple);
      for (const input of inputs) {
        known.add(input);
      }
      visited.set(fn, known);
      active.set(fn, depth + 1);
      return true;
    },
    leave(fn) {
      active.set(fn, (active.get(fn) ?? 1) - 1);
    }
  };
};
const returnedValue = (body) => {
  if (!isBlock(body)) {
    return body;
  }
  for (const step of body.body) {
    if (step.type === "ReturnStatement" && "argument" in step && isNode(step.argument)) {
      return step.argument;
    }
    if (step.type !== "VariableDeclaration" && step.type !== "FunctionDeclaration") {
      return;
    }
  }
  return;
};
const isMethodDefinition = (node) => node.type === "MethodDefinition";
const classConstructor = (node) => {
  for (const member of node.body?.body ?? []) {
    if (isMethodDefinition(member) && member.kind === "constructor" && isFunctionLike(member.value)) {
      return member.value;
    }
  }
  return;
};
const resolvedCallee = (site, input) => {
  const callee = selectedValue(site, input);
  if (callee === null || callee === undefined) {
    return;
  }
  if (isCallExpression(callee)) {
    const factory = selectedValue(site, callee.callee);
    if (isFunctionLike(factory) && factory.async !== true && factory.generator !== true) {
      const { local } = bindCall(site, factory, callee.arguments ?? []);
      const result = selectedValue(local, returnedValue(factory.body));
      if (result !== null && result !== undefined) {
        return { node: result, site: local };
      }
    }
  }
  return { node: callee, site };
};
const invokedFunction = (site, input) => {
  const target = resolvedCallee(site, input);
  return target && isFunctionLike(target.node) ? { fn: target.node, site: target.site } : undefined;
};
const invokedConstructor = (site, input) => {
  const target = resolvedCallee(site, input);
  if (!target) {
    return;
  }
  if (isClassLike(target.node)) {
    const ctor = classConstructor(target.node);
    return ctor ? { fn: ctor, site: target.site } : undefined;
  }
  return isFunctionLike(target.node) && target.node.type !== "ArrowFunctionExpression" && target.node.async !== true && target.node.generator !== true ? { fn: target.node, site: target.site } : undefined;
};

// packages/oxlint-plugin/src/no-one-shot-process-gone.ts
const isProcessKillZero = (site, call) => {
  const callee = unwrapExpr(call.callee);
  if (!isMemberExpression(callee) || callee.computed === true || !isIdentifier(callee.property) || callee.property.name !== "kill") {
    return false;
  }
  const signal = selectedValue(site, call.arguments?.[1]);
  return isLiteral2(signal) && signal.value === 0 && isRuntimeName(site, callee.object, "process");
};
const expectedCallback = (site, call) => {
  const callee = unwrapExpr(call.callee);
  if (!isMemberExpression(callee) || callee.computed === true || !isIdentifier(callee.property) || callee.property.name !== "toThrow" && callee.property.name !== "toThrowError") {
    return;
  }
  const receiver = unwrapExpr(callee.object);
  return isCallExpression(receiver) && isRuntimeName(site, receiver.callee, "expect") ? receiver.arguments?.[0] : undefined;
};
const invokesProbe = (root, assertion) => {
  const pending = [];
  const history = callHistory();
  const enqueue = (site, fn, args) => {
    const { defaults, local } = bindCall(site, fn, args);
    if (!history.enter(fn, local, defaults)) {
      return;
    }
    pending.push({ leave: fn });
    for (const node of defaults) {
      pending.push({ node, site: local });
    }
    if (fn.generator !== true && fn.body !== undefined) {
      pending.push({ node: fn.body, site: local });
    }
  };
  enqueue(root, assertion, []);
  while (pending.length > 0) {
    const next = pending.pop();
    if (!next) {
      break;
    }
    if ("leave" in next) {
      history.leave(next.leave);
      continue;
    }
    if (isFunctionLike(next.node)) {
      continue;
    }
    const { node, site } = next;
    if (isCallExpression(node)) {
      if (isProcessKillZero(site, node)) {
        return true;
      }
      const invoked = invokedFunction(site, node.callee);
      if (invoked) {
        enqueue(invoked.site, invoked.fn, node.arguments ?? []);
      }
    } else if (isNewExpression(node)) {
      const invoked = invokedConstructor(site, node.callee);
      if (invoked) {
        enqueue(invoked.site, invoked.fn, node.arguments ?? []);
      }
    }
    for (const child of evaluatedChildren(site, node)) {
      pending.push({ node: child, site });
    }
  }
  return false;
};
const noOneShotProcessGoneRule = {
  create(context) {
    const site = {
      parameters: new Map,
      source: context.sourceCode
    };
    return {
      CallExpression(node) {
        const arg = expectedCallback(site, node);
        if (arg === undefined) {
          return;
        }
        const assertion = invokedFunction(site, arg);
        if (assertion && invokesProbe(assertion.site, assertion.fn)) {
          context.report({ messageId: "oneShotProcessGone", node });
        }
      }
    };
  },
  meta: {
    docs: {
      description: "Disallow one-shot process-exit assertions in favor of polling helpers."
    },
    messages: {
      oneShotProcessGone: "Avoid a one-shot `process.kill(pid, 0)` in a throw assertion. Poll until ESRCH or a deadline to avoid teardown races."
    },
    schema: [],
    type: "problem"
  }
};

// packages/oxlint-plugin/src/no-shared-tmpdir-in-tests.ts
const fromOs = (source) => {
  const name = staticString2(source);
  return name === "os" || name === "node:os";
};
const isImport = (node) => node.type === "ImportExpression";
const isPattern = (node) => node?.type === "ObjectPattern";
const hasDefault = (node) => node?.type === "AssignmentPattern";
const destructuredKey = (pattern, name) => {
  if (!isPattern(pattern)) {
    return;
  }
  for (const prop of pattern.properties ?? []) {
    if (!isProperty(prop)) {
      continue;
    }
    const value = hasDefault(prop.value) ? prop.value.left : prop.value;
    if (isIdentifier(value) && value.name === name) {
      return propertyName(prop);
    }
  }
  return;
};
const imported = (binding) => {
  const { node, parent } = binding;
  if ("moduleReference" in node) {
    return fromOs(node.moduleReference?.expression) ? "os" : undefined;
  }
  if (!("source" in parent) || !fromOs(parent.source)) {
    return;
  }
  if (node.type === "ImportNamespaceSpecifier") {
    return "namespace";
  }
  const name = "imported" in node ? node.imported?.name : undefined;
  if (node.type === "ImportDefaultSpecifier" || name === "default") {
    return "os";
  }
  return name === "tmpdir" ? "tmpdir" : undefined;
};
const loaded = (source, node) => {
  if (isImport(node)) {
    return fromOs(node.source) ? "namespace" : undefined;
  }
  if (!isCallExpression(node)) {
    return;
  }
  const callee = unwrapExpr(node.callee);
  return isIdentifier(callee) && callee.name === "require" && node.arguments?.length === 1 && fromOs(node.arguments[0]) && bindingOf(source, callee)?.defs[0] === undefined ? "os" : undefined;
};
const matches = (target, actual) => actual === target || target === "os" && actual === "namespace";
const receiver = (target, key) => {
  if (target === "tmpdir" && key === "tmpdir") {
    return "os";
  }
  return target === "os" && key === "default" ? "namespace" : undefined;
};
const memberKey = (node) => node.computed !== true && isIdentifier(node.property) ? node.property.name : staticString2(node.property);
const callsTmpdir = (source, callee) => {
  const seen = new Set;
  let target = "tmpdir";
  let node = unwrapExpr(callee);
  while (node !== undefined && target !== undefined) {
    if (isMemberExpression(node)) {
      target = receiver(target, memberKey(node));
      node = unwrapExpr(node.object);
      continue;
    }
    if (!isIdentifier(node)) {
      return matches(target, loaded(source, node));
    }
    const binding = bindingOf(source, node)?.defs[0];
    if (binding?.type === "ImportBinding") {
      return matches(target, imported(binding));
    }
    if (binding?.type !== "Variable" || seen.has(binding)) {
      return false;
    }
    seen.add(binding);
    const { id, init } = binding.node;
    if (!isIdentifier(id)) {
      target = receiver(target, destructuredKey(id, node.name));
    }
    node = unwrapExpr(init);
  }
  return false;
};
const TEST_FILE = /(?:^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/u;
const parseAllowFiles2 = (options) => {
  const [first] = options;
  if (typeof first === "object" && first !== null && "allowFiles" in first && Array.isArray(first.allowFiles)) {
    return new Set(first.allowFiles.filter((item) => typeof item === "string").map(normalizeOptionPath));
  }
  return new Set;
};
const noSharedTmpdirInTestsRule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    if (!TEST_FILE.test(file) || parseAllowFiles2(context.options).has(file)) {
      return {};
    }
    return {
      CallExpression(node) {
        if (callsTmpdir(context.sourceCode, node.callee)) {
          context.report({ messageId: "sharedTmpdir", node });
        }
      }
    };
  },
  meta: {
    docs: {
      description: "Disallow `os.tmpdir()` calls and aliases in tests in favor of an owned per-test fixture root helper."
    },
    messages: {
      sharedTmpdir: "Avoid calling OS `tmpdir()` directly in tests; allocate an owned per-test fixture root so concurrent test runs cannot race."
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          allowFiles: { items: { type: "string" }, type: "array" }
        },
        type: "object"
      }
    ],
    type: "suggestion"
  }
};

// packages/oxlint-plugin/src/git-env-analysis.ts
const SPAWN_CALLEES = new Set([
  "exec",
  "execFile",
  "execFileAsync",
  "execFileSync",
  "execSync",
  "spawn",
  "spawnSync"
]);
const SHELL_CALLEES = new Set(["exec", "execAsync", "execSync"]);
const lookupScope = (scopes, name) => {
  for (let index = scopes.length - 1;index >= 0; index -= 1) {
    const scope = scopes[index];
    if (scope !== undefined && scope.has(name)) {
      return scope.get(name);
    }
  }
  return;
};
const resolveObject = (node, scopes, seenBindings = new Set) => {
  const expr = unwrapExpr(node);
  if (isObjectExpression(expr)) {
    return { node: expr, scopes };
  }
  if (isIdentifier(expr)) {
    const binding = lookupScope(scopes, expr.name);
    if (binding !== undefined && binding.init !== null && !seenBindings.has(binding)) {
      seenBindings.add(binding);
      return resolveObject(binding.init, binding.scopes, seenBindings);
    }
  }
  return;
};
const findPropertyOutcome = (obj, name, scopes = [], seenObjects = new Set, seenBindings = new Set) => {
  if (seenObjects.has(obj)) {
    return { kind: "unknown" };
  }
  const nextSeenObjects = new Set([...seenObjects, obj]);
  let state = { kind: "absent" };
  for (const prop of obj.properties ?? []) {
    if (isProperty(prop) && propertyName(prop) === name) {
      state = prop.value === undefined ? { kind: "unknown" } : { kind: "found", scopes, value: prop.value };
      continue;
    }
    if (isSpreadElement(prop)) {
      const spreadSeen = new Set(seenBindings);
      const spreadObj = resolveObject(prop.argument, scopes, spreadSeen);
      if (spreadObj === undefined) {
        state = { kind: "unknown" };
      } else {
        const nested = findPropertyOutcome(spreadObj.node, name, spreadObj.scopes, nextSeenObjects, spreadSeen);
        if (nested.kind !== "absent") {
          state = nested;
        }
      }
    }
  }
  return state;
};
const findProperty = (obj, name, scopes = []) => {
  const outcome = findPropertyOutcome(obj, name, scopes);
  return outcome.kind === "found" ? { scopes: outcome.scopes, value: outcome.value } : undefined;
};
const isShellSpawn = (apiName) => SHELL_CALLEES.has(apiName);
const startsWithGit = (node, scopes, shellApi = false, seenBindings = new Set) => {
  const expr = unwrapExpr(node);
  if (expr === undefined) {
    return false;
  }
  const literal = staticString2(expr);
  if (literal !== undefined) {
    return literal === "git" || /^git(?:\s|$)/u.test(literal.trim());
  }
  if (shellApi && isTemplateLiteral2(expr)) {
    const head = expr.quasis[0]?.value.cooked ?? "";
    return /^git(?:\s|$)/u.test(head.trimStart());
  }
  if (isArrayExpression(expr)) {
    return staticString2(expr.elements?.[0]) === "git";
  }
  if (isObjectExpression(expr)) {
    const cmd = findProperty(expr, "cmd", scopes);
    return cmd !== undefined && startsWithGit(cmd.value, cmd.scopes, shellApi, seenBindings);
  }
  if (isIdentifier(expr)) {
    const binding = lookupScope(scopes, expr.name);
    if (binding !== undefined && binding.init !== null && !seenBindings.has(binding)) {
      seenBindings.add(binding);
      return startsWithGit(binding.init, binding.scopes, shellApi, seenBindings);
    }
  }
  return false;
};
const isSanitizedEnv = (node, sanitizers, scopes, seenBindings = new Set) => {
  const expr = unwrapExpr(node);
  if (expr === undefined) {
    return false;
  }
  if (isCallExpression(expr)) {
    const name = calleeName(expr);
    return name !== undefined && sanitizers.has(name);
  }
  if (isIdentifier(expr)) {
    if (sanitizers.has(expr.name)) {
      return true;
    }
    const binding = lookupScope(scopes, expr.name);
    if (binding !== undefined && binding.init !== null && !seenBindings.has(binding)) {
      seenBindings.add(binding);
      return isSanitizedEnv(binding.init, sanitizers, binding.scopes, seenBindings);
    }
    return false;
  }
  if (isObjectExpression(expr)) {
    let hasSanitizerSpread = false;
    for (const prop of expr.properties ?? []) {
      if (isSpreadElement(prop)) {
        if (!isSanitizedEnv(prop.argument, sanitizers, scopes, new Set(seenBindings))) {
          return false;
        }
        hasSanitizerSpread = true;
      } else if (isProperty(prop)) {
        const key = propertyName(prop);
        if (key === undefined || key.startsWith("GIT_")) {
          return false;
        }
      }
    }
    return hasSanitizerSpread;
  }
  return false;
};
const optionsFor = (node, scopes) => {
  const args = node.arguments ?? [];
  for (let index = args.length - 1;index >= 0; index -= 1) {
    const resolved = resolveObject(args[index], scopes);
    if (resolved !== undefined) {
      return resolved;
    }
  }
  return;
};
const spawnApiOf = (node, childProcessNamespaces, spawnAliases) => {
  const callee = unwrapExpr(node.callee);
  if (isIdentifier(callee)) {
    const aliased = spawnAliases.get(callee.name);
    if (aliased !== undefined) {
      return aliased;
    }
    return SPAWN_CALLEES.has(callee.name) ? callee.name : undefined;
  }
  if (isMemberExpression(callee) && callee.computed !== true && isIdentifier(callee.property) && SPAWN_CALLEES.has(callee.property.name)) {
    const receiver = unwrapExpr(callee.object);
    if (isIdentifier(receiver) && (receiver.name === "Bun" || childProcessNamespaces.has(receiver.name))) {
      return callee.property.name;
    }
  }
  return;
};
const pushFunctionScope = (scopes, node) => {
  const scope = new Map;
  const snapshot = [...scopes, scope];
  for (const param of node.params ?? []) {
    if (isIdentifier(param)) {
      scope.set(param.name, { init: null, scopes: snapshot });
    }
  }
  scopes.push(scope);
};

// packages/oxlint-plugin/src/no-unsanitized-git-env.ts
const CHILD_PROCESS_MODULES = new Set(["child_process", "node:child_process"]);
const DEFAULT_SANITIZERS = ["gitReadOnlyEnv", "gitSafeEnv", "testGitEnv"];
const parseSanitizers = (options) => {
  const [first] = options;
  if (typeof first === "object" && first !== null && "sanitizers" in first && Array.isArray(first.sanitizers)) {
    const names = first.sanitizers.filter((item) => typeof item === "string" && item !== "");
    if (names.length > 0) {
      return new Set(names);
    }
  }
  return new Set(DEFAULT_SANITIZERS);
};
const noUnsanitizedGitEnvRule = {
  create(context) {
    const sanitizers = parseSanitizers(context.options);
    const scopes = [new Map];
    const childProcessNamespaces = new Set;
    const spawnAliases = new Map;
    const pushBlock = () => {
      scopes.push(new Map);
    };
    const popScope = () => {
      if (scopes.length > 1) {
        scopes.pop();
      }
    };
    return {
      ArrowFunctionExpression(node) {
        pushFunctionScope(scopes, node);
      },
      "ArrowFunctionExpression:exit": popScope,
      BlockStatement: pushBlock,
      "BlockStatement:exit": popScope,
      CallExpression(node) {
        const api = spawnApiOf(node, childProcessNamespaces, spawnAliases);
        if (api === undefined) {
          return;
        }
        if (!startsWithGit(node.arguments?.[0], scopes, isShellSpawn(api))) {
          return;
        }
        const options = optionsFor(node, scopes);
        const envFound = options === undefined ? undefined : findProperty(options.node, "env", options.scopes);
        if (envFound !== undefined && isSanitizedEnv(envFound.value, sanitizers, envFound.scopes)) {
          return;
        }
        context.report({
          data: { sanitizers: [...sanitizers].join(", ") },
          messageId: "unsanitizedGitEnv",
          node
        });
      },
      FunctionDeclaration(node) {
        pushFunctionScope(scopes, node);
      },
      "FunctionDeclaration:exit": popScope,
      FunctionExpression(node) {
        pushFunctionScope(scopes, node);
      },
      "FunctionExpression:exit": popScope,
      ImportDeclaration(node) {
        const mod = staticString2(node.source);
        if (mod === undefined || !CHILD_PROCESS_MODULES.has(mod)) {
          return;
        }
        for (const spec of node.specifiers ?? []) {
          if (spec.local === undefined) {
            continue;
          }
          if (spec.type === "ImportNamespaceSpecifier" || spec.type === "ImportDefaultSpecifier") {
            childProcessNamespaces.add(spec.local.name);
          } else if (spec.imported !== undefined && SPAWN_CALLEES.has(spec.imported.name)) {
            spawnAliases.set(spec.local.name, spec.imported.name);
          }
        }
      },
      VariableDeclarator(node) {
        if (isIdentifier(node.id)) {
          const snapshot = [...scopes];
          scopes.at(-1)?.set(node.id.name, {
            init: node.init ?? null,
            scopes: snapshot
          });
        }
      }
    };
  },
  meta: {
    docs: {
      description: "Require direct git subprocess spawns to pass a sanitized environment helper."
    },
    messages: {
      unsanitizedGitEnv: "Direct git subprocess call must pass a sanitized `env` ({{sanitizers}}) so hook-exported GIT_DIR cannot override cwd or `-C`."
    },
    schema: [
      {
        additionalProperties: false,
        properties: {
          sanitizers: { items: { type: "string" }, type: "array" }
        },
        type: "object"
      }
    ],
    type: "problem"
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
    "no-inline-path-containment": noInlinePathContainmentRule,
    "no-nested-barrel": noNestedBarrelRule,
    "no-one-shot-process-gone": noOneShotProcessGoneRule,
    "no-shared-tmpdir-in-tests": noSharedTmpdirInTestsRule,
    "no-unsanitized-git-env": noUnsanitizedGitEnvRule
  }
};
const src_default = ropesPlugin;
export {
  src_default as default
};
