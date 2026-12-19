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
const propertyName = (prop) => {
  if (prop.computed !== true && isIdentifier(prop.key)) {
    return prop.key.name;
  }
  return staticString2(prop.key);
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
const stableValue = (source, input) => {
  let node = unwrapExpr(input);
  const seen = new Set;
  while (isIdentifier(node)) {
    const binding = bindingOf(source, node);
    if (!binding || binding.defs.length === 0) {
      return node;
    }
    if (seen.has(binding) || binding.defs.length !== 1 || binding.references.some((ref) => ref.isWrite() && ref.init !== true)) {
      return;
    }
    seen.add(binding);
    const [def] = binding.defs;
    if (def?.type !== "Variable" || !isIdentifier(def.node.id)) {
      return node;
    }
    node = unwrapExpr(def.node.init);
  }
  return node;
};

// packages/oxlint-plugin/src/path-flow.ts
const union = (a, b) => [
  ...new Set([...a, ...b])
];
const pathFlow = (source) => {
  let current = new Map;
  const saved = new WeakMap;
  const fork = (node) => {
    if (!saved.has(node)) {
      saved.set(node, current);
      current = new Map(current);
    }
  };
  const optional = (node) => {
    if (node.parent) {
      fork(node.parent);
    }
  };
  const alternate = (node) => {
    const { parent } = node;
    const before = parent && saved.get(parent);
    if (parent && before) {
      saved.set(parent, current);
      current = new Map(before);
    }
  };
  const join = (node) => {
    const other = saved.get(node);
    if (!other) {
      return;
    }
    for (const [binding, origins] of other) {
      current.set(binding, union(origins, current.get(binding) ?? []));
    }
    saved.delete(node);
  };
  const restore = (node) => {
    current = saved.get(node) ?? current;
    saved.delete(node);
  };
  const write = (name, value) => {
    if (!isIdentifier(name)) {
      return;
    }
    const binding = bindingOf(source, name);
    if (!binding) {
      return;
    }
    if (value.length === 0) {
      current.delete(binding);
    } else {
      current.set(binding, value);
    }
  };
  return {
    lookup: (binding) => current.get(binding),
    visitors: (read) => ({
      ArrowFunctionExpression: fork,
      "ArrowFunctionExpression:exit": restore,
      "AssignmentExpression:exit"(node) {
        const value = read(node.right);
        if (node.operator === "=") {
          write(node.left, value);
        } else if (node.operator === "&&=" || node.operator === "||=" || node.operator === "??=") {
          write(node.left, union(read(node.left), value));
        } else {
          write(node.left, []);
        }
      },
      CatchClause: fork,
      "CatchClause:exit": join,
      "ConditionalExpression > .alternate": alternate,
      "ConditionalExpression > .consequent": optional,
      "ConditionalExpression:exit": join,
      "ForInStatement > .body": optional,
      "ForInStatement:exit": join,
      "ForOfStatement > .body": optional,
      "ForOfStatement:exit": join,
      "ForStatement > .body"(node) {
        if (node.parent) {
          join(node.parent);
          fork(node.parent);
        }
      },
      "ForStatement > .update": optional,
      "ForStatement:exit": join,
      FunctionDeclaration: fork,
      "FunctionDeclaration:exit": restore,
      FunctionExpression: fork,
      "FunctionExpression:exit": restore,
      "IfStatement > .alternate": alternate,
      "IfStatement > .consequent": optional,
      "IfStatement:exit": join,
      "LogicalExpression > .right": optional,
      "LogicalExpression:exit": join,
      SwitchCase: fork,
      "SwitchCase:exit": join,
      "VariableDeclarator:exit"(node) {
        if (node.init) {
          write(node.id, read(node.init));
        }
      },
      "WhileStatement > .body": optional,
      "WhileStatement:exit": join
    })
  };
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

// packages/oxlint-plugin/src/path-api.ts
const moduleFamily = (name) => {
  if (/^(?:node:)?path(?:\/(?:posix|win32))?$/u.test(name)) {
    return "path";
  }
  if (/^(?:node:)?fs(?:\/promises)?$/u.test(name)) {
    return "fs";
  }
  return;
};
const variant = (family, name) => family === "path" ? name === "win32" || name === "posix" : family === "fs" && name === "promises";
const isImport = (node) => node.type === "ImportExpression";
const awaited = (node) => {
  let { parent } = node;
  while (parent && unwrapExpr(parent) === node) {
    if (parent.type === "AwaitExpression") {
      return true;
    }
    ({ parent } = parent);
  }
  return false;
};
const namespace = (source, node) => {
  if (!node) {
    return;
  }
  if (isIdentifier(node) && bindingOf(source, node)?.defs[0] === undefined) {
    return node.name === "fs" || node.name === "path" ? node.name : undefined;
  }
  if (isImport(node)) {
    const name = staticString2(node.source);
    return name !== undefined && awaited(node) ? moduleFamily(name) : undefined;
  }
  const ref = moduleReference(source, node);
  if (!ref) {
    return;
  }
  const family = moduleFamily(ref.module);
  return ref.member === undefined || ref.member === "default" || variant(family, ref.member) ? family : undefined;
};
const receiver = (source, input, seen = new Set) => {
  const node = stableValue(source, input);
  if (isMemberExpression(node) && node.computed !== true && isIdentifier(node.property)) {
    const family = receiver(source, node.object, seen);
    return variant(family, node.property.name) ? family : undefined;
  }
  if (isIdentifier(node)) {
    const binding = bindingOf(source, node);
    const def = binding?.defs[0];
    if (binding && def?.type === "Variable" && !seen.has(binding)) {
      const name = selectedMember(def.node.id, node.name);
      if (name !== undefined) {
        seen.add(binding);
        const family = receiver(source, def.node.init ?? undefined, seen);
        return name === "default" || variant(family, name) ? family : undefined;
      }
    }
  }
  return namespace(source, node);
};
const supported = (family, name) => {
  if (!family || name === undefined) {
    return;
  }
  if (family === "fs") {
    return name === "realpath" || name === "realpathSync" ? name : undefined;
  }
  return name;
};
const pathApi = (source, input) => {
  const node = stableValue(source, input);
  if (isIdentifier(node)) {
    const def = bindingOf(source, node)?.defs[0];
    if (def === undefined) {
      return node.name;
    }
    if (def.type === "Variable") {
      const name = selectedMember(def.node.id, node.name);
      return supported(receiver(source, def.node.init ?? undefined), name);
    }
    const ref = moduleReference(source, node);
    return ref && supported(moduleFamily(ref.module), ref.member);
  }
  if (!isMemberExpression(node)) {
    return;
  }
  const name = node.computed !== true && isIdentifier(node.property) ? node.property.name : staticString2(node.property);
  return supported(receiver(source, node.object), name);
};

// packages/oxlint-plugin/src/path-values.ts
const isConditional = (node) => node?.type === "ConditionalExpression" && ("consequent" in node) && ("alternate" in node);
const literalKinds = (value) => {
  if (value === "..") {
    return ["parent"];
  }
  if (value === "/" || value === "\\") {
    return ["separator"];
  }
  return /^\.\.[/\\]/u.test(value) ? ["parentPrefix"] : [];
};
const combined = (left, right) => {
  if (left.includes("parentPrefix") || left.includes("rootPrefix")) {
    return left;
  }
  if (!right.includes("separator")) {
    return [];
  }
  return left.includes("parent") ? ["parentPrefix"] : ["rootPrefix"];
};
const template = (node, read) => {
  const head = node.quasis[0]?.value.cooked;
  const after = node.quasis[1]?.value.cooked;
  const [first, second] = node.expressions;
  if (!first) {
    return literalKinds(head ?? "");
  }
  if (head === "..") {
    return combined(["parent"], read(first));
  }
  if (head !== "") {
    return [];
  }
  const left = read(first);
  if (after === "/" || after === "\\") {
    return combined(left, ["separator"]);
  }
  return after === "" ? combined(left, read(second)) : [];
};
const splitFirst = (node, read) => {
  const index = unwrapExpr(node.property);
  const call = unwrapExpr(node.object);
  if (node.computed !== true || !isLiteral2(index) || index.value !== 0 || !isCallExpression(call)) {
    return [];
  }
  const method = unwrapExpr(call.callee);
  if (isMemberExpression(method) && method.computed !== true && isIdentifier(method.property) && method.property.name === "split" && read(call.arguments?.[0]).includes("separator") && read(method.object).includes("relative")) {
    return ["first"];
  }
  return [];
};
const callKinds = (node, read, api) => {
  if (api === "relative") {
    return ["relative"];
  }
  if (api === "resolve" || api === "realpath" || api === "realpathSync") {
    return ["absolute"];
  }
  const callee = unwrapExpr(node.callee);
  if (isMemberExpression(callee) && callee.computed !== true && isIdentifier(callee.property) && (callee.property.name === "replace" || callee.property.name === "replaceAll")) {
    return read(callee.object).includes("relative") ? ["relative"] : [];
  }
  if (api !== undefined && /^(?:normalize(?:[A-Z]\w*)?|toPosix)$/u.test(api)) {
    return (node.arguments ?? []).some((arg) => read(arg).includes("relative")) ? ["relative"] : [];
  }
  return [];
};
const pathValues = (source, lookup) => {
  const values = new WeakMap;
  const consequents = new WeakMap;
  const read = (input) => {
    const node = unwrapExpr(input);
    if (!node) {
      return [];
    }
    const cached = values.get(node);
    if (cached) {
      return cached;
    }
    if (isIdentifier(node)) {
      const binding = bindingOf(source, node);
      const local = binding && lookup(binding);
      if (local) {
        return local;
      }
      if (pathApi(source, node) === "sep") {
        return ["separator"];
      }
    }
    const value = staticString2(node);
    return value === undefined ? [] : literalKinds(value);
  };
  return {
    binary(node) {
      if (node.operator === "+") {
        values.set(node, combined(read(node.left), read(node.right)));
      }
    },
    call(node) {
      const api = pathApi(source, node.callee);
      values.set(node, callKinds(node, read, api));
      return api;
    },
    conditional(node) {
      const consequent = consequents.get(node) ?? read(node.consequent);
      consequents.delete(node);
      values.set(node, union(consequent, read(node.alternate)));
    },
    conditionalConsequent(node) {
      if (isConditional(node)) {
        consequents.set(node, read(node.consequent));
      }
    },
    member: (node) => {
      values.set(node, pathApi(source, node) === "sep" ? ["separator"] : splitFirst(node, read));
    },
    read,
    template: (node) => {
      values.set(node, template(node, read));
    }
  };
};

// packages/oxlint-plugin/src/no-inline-path-containment.ts
const EQUALITY_OPS = new Set(["==", "===", "!=", "!=="]);
const parseAllowFiles = (options) => {
  const [first] = options;
  if (typeof first === "object" && first !== null && "allowFiles" in first && Array.isArray(first.allowFiles)) {
    return new Set(first.allowFiles.filter((item) => typeof item === "string").map(normalizeOptionPath));
  }
  return new Set;
};
const pathOperand = (left, right) => (left.includes("relative") || left.includes("first")) && right.includes("parent");
const methodCheck = (method, receiver, argument) => {
  if (method !== "startsWith" && method !== "includes") {
    return;
  }
  if (receiver.includes("relative") && (argument.includes("parent") || argument.includes("parentPrefix"))) {
    return "relativeCheck";
  }
  if (method === "startsWith" && receiver.includes("absolute") && argument.includes("rootPrefix")) {
    return "prefixCheck";
  }
  return;
};
const noInlinePathContainmentRule = {
  create(context) {
    const file = relativeToCwd(context.filename, context.cwd);
    if (parseAllowFiles(context.options).has(file)) {
      return {};
    }
    const flow = pathFlow(context.sourceCode);
    const values = pathValues(context.sourceCode, flow.lookup);
    const { read } = values;
    const branches = flow.visitors(read);
    const groups = new WeakMap;
    const comparisons = new WeakMap;
    const duplicate = (node, operand) => {
      const { parent } = node;
      const id = unwrapExpr(operand);
      if (parent?.type !== "LogicalExpression" || !isIdentifier(id) || node.operator === undefined) {
        return false;
      }
      const binding = bindingOf(context.sourceCode, id);
      if (!binding) {
        return false;
      }
      const group = groups.get(parent) ?? parent;
      const compared = comparisons.get(binding) ?? new WeakMap;
      comparisons.set(binding, compared);
      const operators = compared.get(group) ?? new Set;
      if (operators.has(node.operator)) {
        return true;
      }
      operators.add(node.operator);
      compared.set(group, operators);
      return false;
    };
    return {
      ...branches,
      "AssignmentExpression:exit"(node) {
        branches["AssignmentExpression:exit"](node);
        if (isIdentifier(node.left)) {
          const binding = bindingOf(context.sourceCode, node.left);
          if (binding) {
            comparisons.delete(binding);
          }
        }
      },
      "BinaryExpression:exit"(node) {
        values.binary(node);
        if (node.operator === undefined || !EQUALITY_OPS.has(node.operator)) {
          return;
        }
        const left = read(node.left);
        const right = read(node.right);
        const operand = pathOperand(left, right) ? node.left : undefined;
        const value = operand ?? (pathOperand(right, left) ? node.right : undefined);
        if (value && !duplicate(node, value)) {
          context.report({ messageId: "relativeCheck", node });
        }
      },
      "CallExpression:exit"(node) {
        const api = values.call(node);
        const arg = read(node.arguments?.[0]);
        if (api === "isAbsolute" && arg.includes("relative")) {
          context.report({ messageId: "relativeCheck", node });
          return;
        }
        const callee = unwrapExpr(node.callee);
        if (!isMemberExpression(callee) || callee.computed === true || !isIdentifier(callee.property)) {
          return;
        }
        const messageId = methodCheck(callee.property.name, read(callee.object), arg);
        if (messageId !== undefined) {
          context.report({ messageId, node });
        }
      },
      "ConditionalExpression > .alternate"(node) {
        values.conditionalConsequent(node.parent);
        branches["ConditionalExpression > .alternate"](node);
      },
      "ConditionalExpression:exit"(node) {
        values.conditional(node);
        branches["ConditionalExpression:exit"](node);
      },
      LogicalExpression(node) {
        const { parent } = node;
        if (parent?.type === "LogicalExpression" && "operator" in parent && parent.operator === node.operator) {
          groups.set(node, groups.get(parent) ?? parent);
        }
      },
      "MemberExpression:exit": values.member,
      "TemplateLiteral:exit": values.template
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
const isImport2 = (node) => node.type === "ImportExpression";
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
  if (isImport2(node)) {
    return fromOs(node.source) ? "namespace" : undefined;
  }
  if (!isCallExpression(node)) {
    return;
  }
  const callee = unwrapExpr(node.callee);
  return isIdentifier(callee) && callee.name === "require" && node.arguments?.length === 1 && fromOs(node.arguments[0]) && bindingOf(source, callee)?.defs[0] === undefined ? "os" : undefined;
};
const matches = (target, actual) => actual === target || target === "os" && actual === "namespace";
const receiver2 = (target, key) => {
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
      target = receiver2(target, memberKey(node));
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
      target = receiver2(target, destructuredKey(id, node.name));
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
const spreadParts = function* spreadParts(source, input) {
  const pending = [input];
  const active = new Set;
  const complete = new Set;
  while (pending.length > 0) {
    const step = pending.pop();
    if (step && "leave" in step) {
      active.delete(step.leave);
      complete.add(step.leave);
      continue;
    }
    if (isProperty(step)) {
      yield step;
      continue;
    }
    const node = stableValue(source, isSpreadElement(step) ? step.argument : step);
    if (!isObjectExpression(node)) {
      yield node;
      continue;
    }
    if (active.has(node)) {
      yield;
      return;
    }
    if (complete.has(node)) {
      continue;
    }
    active.add(node);
    pending.push({ leave: node });
    for (const prop of node.properties ?? []) {
      pending.push(prop);
    }
  }
};
const lastProperty = (source, input, name) => {
  for (const part of spreadParts(source, input)) {
    if (!isProperty(part)) {
      return;
    }
    const key = propertyName(part);
    if (key === undefined) {
      return;
    }
    if (key === name) {
      return part.value;
    }
  }
  return;
};
const sanitizerCall = (source, callee, names) => {
  const node = stableValue(source, callee);
  if (isIdentifier(node)) {
    const def = bindingOf(source, node)?.defs[0];
    if (!def || def.type === "FunctionName" && def.node.type === "TSDeclareFunction") {
      return names.has(node.name);
    }
    const member = moduleReference(source, node)?.member;
    return member !== undefined && names.has(member === "default" ? node.name : member);
  }
  if (isMemberExpression(node) && node.computed !== true && isIdentifier(node.property) && names.has(node.property.name)) {
    const receiver = stableValue(source, node.object);
    if (!receiver) {
      return false;
    }
    const ref = moduleReference(source, receiver);
    return ref !== undefined && (ref.member === undefined || ref.member === "default");
  }
  return false;
};
const safeOverride = (property) => {
  const name = propertyName(property)?.toUpperCase();
  if (name === undefined) {
    return false;
  }
  if (!name.startsWith("GIT_") || /^GIT_(?:AUTHOR|COMMITTER)_(?:NAME|EMAIL)$/u.test(name)) {
    return true;
  }
  const value = staticString2(property.value);
  if (name === "GIT_PAGER") {
    return value === "cat";
  }
  return (name === "GIT_NO_LAZY_FETCH" || name === "GIT_OPTIONAL_LOCKS") && (value === "0" || value === "1");
};
const isSanitizedEnv = (source, input, names) => {
  let found = false;
  for (const part of spreadParts(source, input)) {
    if (isCallExpression(part)) {
      if (!sanitizerCall(source, part.callee, names)) {
        return false;
      }
      found = true;
    } else if (!isProperty(part) || !safeOverride(part)) {
      return false;
    }
  }
  return found;
};

// packages/oxlint-plugin/src/git-launcher.ts
const launchers = new Set([
  "exec",
  "execFile",
  "execFileAsync",
  "execFileSync",
  "execSync",
  "spawn",
  "spawnSync"
]);
const childNames = new Set(["child", "child_process", "childProcess", "cp"]);
const globalReceiver = (module, name) => {
  if (module === "child_process") {
    return childNames.has(name);
  }
  return name === (module === "bun" ? "Bun" : module);
};
const fromModule = (mod, expected) => mod === expected || mod === `node:${expected}`;
const memberOn = (source, receiver, mod, name) => {
  const object = stableValue(source, receiver);
  if (!object) {
    return;
  }
  if (isIdentifier(object) && bindingOf(source, object)?.defs[0] === undefined) {
    return globalReceiver(mod, object.name) ? name : undefined;
  }
  const ref = moduleReference(source, object);
  return ref && fromModule(ref.module, mod) && (ref.member === undefined || ref.member === "default") ? name : undefined;
};
const apiMember = (source, input, mod) => {
  const node = stableValue(source, input);
  if (!node) {
    return;
  }
  if (isIdentifier(node)) {
    if (bindingOf(source, node)?.defs[0] === undefined) {
      return mod === "bun" ? undefined : node.name;
    }
    const def = bindingOf(source, node)?.defs[0];
    if (def?.type === "Variable") {
      const member = selectedMember(def.node.id, node.name);
      return memberOn(source, def.node.init, mod, member);
    }
    const ref = moduleReference(source, node);
    return ref && fromModule(ref.module, mod) ? ref.member : undefined;
  }
  if (!isMemberExpression(node)) {
    return;
  }
  const name = node.computed !== true && isIdentifier(node.property) ? node.property.name : staticString2(node.property);
  return memberOn(source, node.object, mod, name);
};
const launcher = (source, input) => {
  let node = stableValue(source, input);
  const seen = new Set;
  while (isCallExpression(node)) {
    if (seen.has(node) || apiMember(source, node.callee, "util") !== "promisify") {
      return;
    }
    seen.add(node);
    node = stableValue(source, node.arguments?.[0]);
  }
  const child = apiMember(source, node, "child_process");
  if (child !== undefined && launchers.has(child)) {
    return { api: child, node: true };
  }
  const bun = apiMember(source, node, "bun");
  return bun === "spawn" || bun === "spawnSync" ? { api: bun, node: false } : undefined;
};
const executable = /^git(?:\.exe)?$/iu;
const shellCommand = /^\s*(?:git(?:\.exe)?|"git(?:\.exe)?"|'git(?:\.exe)?')(?=\s|$)/iu;
const isGitShellText = (node) => {
  if (isTemplateLiteral2(node) && node.expressions.length > 0) {
    const prefix = node.quasis[0]?.value.cooked;
    return typeof prefix === "string" && shellCommand.test(`${prefix}?`);
  }
  const text = staticString2(node);
  return text !== undefined && shellCommand.test(text);
};
const gitArgv = (source, input) => {
  let node = stableValue(source, input);
  const seen = new Set;
  if (isObjectExpression(node)) {
    node = stableValue(source, lastProperty(source, node, "cmd"));
  }
  while (isArrayExpression(node)) {
    if (seen.has(node)) {
      return false;
    }
    seen.add(node);
    const first = unwrapExpr(node.elements?.[0]);
    if (!isSpreadElement(first)) {
      return executable.test(staticString2(stableValue(source, first)) ?? "");
    }
    node = stableValue(source, first.argument);
  }
  return executable.test(staticString2(node) ?? "");
};
const optionsFor = (source, first, second, third, exec) => {
  if (isObjectExpression(first)) {
    return first;
  }
  return exec || isObjectExpression(stableValue(source, second)) ? second : third;
};
const usesShell = (source, options) => {
  const prop = lastProperty(source, options, "shell");
  if (prop === undefined) {
    return false;
  }
  const shell = stableValue(source, prop);
  if (shell === undefined) {
    return true;
  }
  if (isLiteral2(shell)) {
    return Boolean(shell.value);
  }
  if (isIdentifier(shell) && shell.name === "undefined" && bindingOf(source, shell)?.defs[0] === undefined) {
    return false;
  }
  return staticString2(shell) !== "";
};
const gitInvocation = (source, call) => {
  const launch = launcher(source, call.callee);
  if (!launch) {
    return;
  }
  const [command, second, third] = call.arguments ?? [];
  const first = stableValue(source, command);
  const exec = launch.api === "exec" || launch.api === "execSync";
  const options = optionsFor(source, first, second, third, exec);
  const shell = exec || launch.node && usesShell(source, options);
  if (!(shell ? isGitShellText(first) : gitArgv(source, first))) {
    return;
  }
  return { env: lastProperty(source, options, "env") };
};

// packages/oxlint-plugin/src/git-shell.ts
const setters = new Set(["env", "cwd", "quiet", "nothrow", "throws"]);
const terminals = new Set([
  "text",
  "json",
  "bytes",
  "blob",
  "arrayBuffer",
  "lines",
  "then",
  "catch",
  "finally",
  "run"
]);
const methodName = (node) => {
  if (!isMemberExpression(node)) {
    return;
  }
  return node.computed !== true && isIdentifier(node.property) ? node.property.name : staticString2(node.property);
};
const shellReceiver = (source, input) => {
  let node = stableValue(source, input);
  const seen = new Set;
  while (isCallExpression(node)) {
    const callee = unwrapExpr(node.callee);
    if (!isMemberExpression(callee) || !setters.has(methodName(callee) ?? "") || seen.has(node)) {
      return;
    }
    seen.add(node);
    node = stableValue(source, callee.object);
  }
  if (node?.type === "TaggedTemplateExpression") {
    return node;
  }
  return apiMember(source, node, "bun") === "$" ? "tag" : undefined;
};
const conditional = new Set([
  "IfStatement",
  "ConditionalExpression",
  "LogicalExpression",
  "SwitchCase",
  "WhileStatement",
  "ForStatement",
  "ForOfStatement",
  "ForInStatement",
  "TryStatement",
  "CatchClause"
]);
const scopeOf = (node) => {
  let owner = node;
  let arm;
  while (owner.parent && !isFunctionLike(owner)) {
    if (conditional.has(owner.parent.type)) {
      arm ??= owner.parent.type === "SwitchCase" ? owner.parent : owner;
    }
    owner = owner.parent;
  }
  return { arm, owner };
};
const effective = (setting, scope) => !setting?.scope.arm || setting.scope.arm === scope.arm ? setting?.env : undefined;
const gitShell = (source, check) => {
  const defaults = new WeakMap;
  const commands = new Map;
  const finish = (node) => {
    const command = commands.get(node);
    if (command) {
      check(node, command);
      commands.delete(node);
    }
  };
  return {
    "AwaitExpression:exit"(node) {
      const command = shellReceiver(source, node.argument);
      if (command !== undefined && command !== "tag" && commands.get(command)?.scope.owner === scopeOf(node).owner) {
        finish(command);
      }
    },
    "CallExpression:exit"(node) {
      const callee = unwrapExpr(node.callee);
      const method = methodName(callee);
      if (!isMemberExpression(callee) || method === undefined || method !== "env" && !terminals.has(method)) {
        return;
      }
      const scope = scopeOf(node);
      const receiver = shellReceiver(source, callee.object);
      if (receiver === undefined) {
        if (method === "env") {
          defaults.delete(scope.owner);
          for (const [key, command] of commands) {
            if (command.scope.owner === scope.owner) {
              commands.set(key, { env: undefined, scope: command.scope });
            }
          }
        }
        return;
      }
      const setting = { env: node.arguments?.[0], scope };
      if (receiver === "tag") {
        if (method === "env") {
          defaults.set(scope.owner, setting);
        }
        return;
      }
      const command = commands.get(receiver);
      if (command?.scope.owner !== scope.owner) {
        return;
      }
      if (method === "env") {
        commands.set(receiver, {
          env: effective(setting, command.scope),
          scope: command.scope
        });
      } else {
        finish(receiver);
      }
    },
    "Program:exit"() {
      for (const [node, command] of commands) {
        check(node, command);
      }
    },
    "TaggedTemplateExpression:exit"(node) {
      if (!isGitShellText(node.quasi) || shellReceiver(source, node.tag) !== "tag") {
        return;
      }
      const scope = scopeOf(node);
      commands.set(node, {
        env: effective(defaults.get(scope.owner), scope),
        scope
      });
    }
  };
};

// packages/oxlint-plugin/src/no-unsanitized-git-env.ts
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
    const check = (node, call) => {
      if (call && !isSanitizedEnv(context.sourceCode, call.env, sanitizers)) {
        context.report({
          data: { sanitizers: [...sanitizers].join(", ") },
          messageId: "unsanitizedGitEnv",
          node
        });
      }
    };
    return {
      CallExpression(node) {
        check(node, gitInvocation(context.sourceCode, node));
      },
      ...gitShell(context.sourceCode, check)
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
