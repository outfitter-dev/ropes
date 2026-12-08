import { tokenizeModule } from "./module-tokens.ts";
import type { Token } from "./module-tokens.ts";

export type StaticModuleResult =
  | {
      readonly comments: readonly string[];
      readonly importedPath: string;
      readonly ok: true;
      readonly presetName: string;
      readonly settings: Readonly<Record<string, unknown>>;
    }
  | { readonly ok: false; readonly reason: string };

export interface StaticModuleOptions {
  readonly expectedImports: readonly string[];
  readonly mode: "extends" | "spread";
  readonly pkg: string;
  readonly rootPath: string;
}

class Parser {
  private pos = 0;
  readonly tokens: readonly Token[];

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  take(): Token | undefined {
    const token = this.tokens[this.pos];
    this.pos += 1;
    return token;
  }

  eatPunct(value: string): boolean {
    const next = this.peek();
    if (next?.kind === "punct" && next.value === value) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  eatIdent(value: string): boolean {
    const next = this.peek();
    if (next?.kind === "ident" && next.value === value) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  parseArray():
    | { readonly ok: true; readonly value: unknown[] }
    | { readonly ok: false } {
    const items: unknown[] = [];
    while (!this.eatPunct("]")) {
      const item = this.parseValue();
      if (!item.ok) {
        return { ok: false };
      }
      items.push(item.value);
      if (!this.eatPunct(",") && this.peek()?.value !== "]") {
        return { ok: false };
      }
    }
    return { ok: true, value: items };
  }

  parseObject():
    | { readonly ok: true; readonly value: Record<string, unknown> }
    | { readonly ok: false } {
    const obj: Record<string, unknown> = {};
    while (!this.eatPunct("}")) {
      const key = this.take();
      if (
        key === undefined ||
        (key.kind !== "ident" && key.kind !== "string")
      ) {
        return { ok: false };
      }
      if (Object.hasOwn(obj, key.value) || !this.eatPunct(":")) {
        return { ok: false };
      }
      const value = this.parseValue();
      if (!value.ok) {
        return { ok: false };
      }
      obj[key.value] = value.value;
      if (!this.eatPunct(",") && this.peek()?.value !== "}") {
        return { ok: false };
      }
    }
    return { ok: true, value: obj };
  }

  parseValue():
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false } {
    const token = this.peek();
    if (token === undefined) {
      return { ok: false };
    }
    if (token.kind === "string" || token.kind === "number") {
      this.take();
      return { ok: true, value: token.value };
    }
    if (
      token.kind === "ident" &&
      (token.value === "true" || token.value === "false")
    ) {
      this.take();
      return { ok: true, value: token.value === "true" };
    }
    if (this.eatPunct("[")) {
      return this.parseArray();
    }
    if (this.eatPunct("{")) {
      return this.parseObject();
    }
    return { ok: false };
  }
}

export const normalizeModuleImport = (specifier: string): string =>
  specifier.replace(/^\.\//u, "").replace(/\.ts$/u, "");

const parseNamedImport = (
  parser: Parser,
  pkg: string,
  alreadySeen: boolean
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  if (alreadySeen) {
    return { ok: false, reason: "it imports `defineConfig` more than once." };
  }
  const name = parser.take();
  if (name?.kind !== "ident" || name.value !== "defineConfig") {
    return {
      ok: false,
      reason: "only `defineConfig` and the managed preset import may be used.",
    };
  }
  parser.eatPunct(",");
  if (!parser.eatPunct("}") || !parser.eatIdent("from")) {
    return { ok: false, reason: "unsupported import statement." };
  }
  const from = parser.take();
  if (from?.kind !== "string" || from.value !== pkg) {
    return {
      ok: false,
      reason: `unexpected import source; expected \`${pkg}\`.`,
    };
  }
  parser.eatPunct(";");
  return { ok: true };
};

const parseDefaultImport = (
  parser: Parser,
  accepted: ReadonlyMap<string, string>,
  alreadySeen: boolean
):
  | {
      readonly importedPath: string;
      readonly ok: true;
      readonly presetName: string;
    }
  | { readonly ok: false; readonly reason: string } => {
  if (alreadySeen) {
    return { ok: false, reason: "it has multiple default imports." };
  }
  const def = parser.take();
  if (def?.kind !== "ident" || !parser.eatIdent("from")) {
    return { ok: false, reason: "unsupported import statement." };
  }
  const from = parser.take();
  const matched =
    from?.kind === "string"
      ? accepted.get(normalizeModuleImport(from.value))
      : undefined;
  if (matched === undefined) {
    return {
      ok: false,
      reason: "it imports a module other than the Ropes-managed config.",
    };
  }
  parser.eatPunct(";");
  return { importedPath: matched, ok: true, presetName: def.value };
};

const parseImports = (
  parser: Parser,
  options: StaticModuleOptions
):
  | {
      readonly defineHelper: boolean;
      readonly importedPath: string;
      readonly ok: true;
      readonly presetName: string;
    }
  | { readonly ok: false; readonly reason: string } => {
  let defineHelper = false;
  let presetName: string | undefined;
  let importedPath: string | undefined;
  const accepted = new Map(
    options.expectedImports.map((entry) => [
      normalizeModuleImport(entry),
      entry,
    ])
  );
  while (parser.eatIdent("import")) {
    if (parser.eatPunct("{")) {
      const named = parseNamedImport(parser, options.pkg, defineHelper);
      if (!named.ok) {
        return named;
      }
      defineHelper = true;
      continue;
    }
    const def = parseDefaultImport(parser, accepted, presetName !== undefined);
    if (!def.ok) {
      return def;
    }
    ({ importedPath, presetName } = def);
  }
  return presetName === undefined || importedPath === undefined
    ? { ok: false, reason: "it does not import the Ropes-managed config." }
    : { defineHelper, importedPath, ok: true, presetName };
};

const parseSpreadBase = (
  parser: Parser,
  presetName: string,
  sawBase: boolean,
  hasSettings: boolean
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  if (!parser.eatIdent(presetName)) {
    return { ok: false, reason: "it spreads a non-literal expression." };
  }
  if (sawBase) {
    return {
      ok: false,
      reason: "it spreads the Ropes-managed config more than once.",
    };
  }
  if (hasSettings) {
    return {
      ok: false,
      reason:
        "settings appear before the preset spread, so relocating them would change override precedence.",
    };
  }
  parser.eatPunct(",");
  return { ok: true };
};

const parseExtendsBase = (
  parser: Parser,
  presetName: string,
  sawBase: boolean
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  if (sawBase) {
    return {
      ok: false,
      reason: "it declares the Ropes-managed base more than once.",
    };
  }
  const ok = parser.eatPunct("[") && parser.eatIdent(presetName);
  parser.eatPunct(",");
  if (!ok || !parser.eatPunct("]")) {
    return {
      ok: false,
      reason: "`extends` must contain only the Ropes-managed config.",
    };
  }
  parser.eatPunct(",");
  return { ok: true };
};

const parseBody = (
  parser: Parser,
  presetName: string,
  mode: "extends" | "spread"
):
  | { readonly ok: true; readonly settings: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string } => {
  let sawBase = false;
  const settings: Record<string, unknown> = {};
  while (!parser.eatPunct("}")) {
    if (parser.eatPunct("...")) {
      const spread = parseSpreadBase(
        parser,
        presetName,
        sawBase,
        Object.keys(settings).length > 0
      );
      if (!spread.ok) {
        return spread;
      }
      sawBase = true;
      continue;
    }
    const key = parser.take();
    if (key === undefined || (key.kind !== "ident" && key.kind !== "string")) {
      return { ok: false, reason: "it contains non-literal object entries." };
    }
    if (!parser.eatPunct(":")) {
      return {
        ok: false,
        reason: "it contains shorthand or method properties.",
      };
    }
    if (mode === "extends" && key.value === "extends") {
      const ext = parseExtendsBase(parser, presetName, sawBase);
      if (!ext.ok) {
        return ext;
      }
      sawBase = true;
      continue;
    }
    if (Object.hasOwn(settings, key.value)) {
      return {
        ok: false,
        reason: `it declares \`${key.value}\` more than once.`,
      };
    }
    const parsed = parser.parseValue();
    if (!parsed.ok) {
      return {
        ok: false,
        reason: `setting \`${key.value}\` uses non-literal executable TypeScript.`,
      };
    }
    settings[key.value] = parsed.value;
    if (!parser.eatPunct(",") && parser.peek()?.value !== "}") {
      return { ok: false, reason: "unexpected syntax in config object." };
    }
  }
  return sawBase
    ? { ok: true, settings }
    : { ok: false, reason: "it does not build on the Ropes-managed config." };
};

/**
 * Strictly parses a static literal TypeScript root config module. Any
 * non-literal or executable TypeScript construct is refused fail-closed.
 */
export const parseStaticModuleConfig = (
  text: string,
  options: StaticModuleOptions
): StaticModuleResult => {
  const refuse = (detail: string): StaticModuleResult => ({
    ok: false,
    reason: `${options.rootPath} cannot be relocated automatically: ${detail}`,
  });
  const tokenized = tokenizeModule(text);
  if (tokenized === null) {
    return refuse("it contains non-literal executable TypeScript syntax.");
  }
  const parser = new Parser(tokenized.tokens);
  const imports = parseImports(parser, options);
  if (!imports.ok) {
    return refuse(imports.reason);
  }
  if (!parser.eatIdent("export") || !parser.eatIdent("default")) {
    return refuse("it contains statements outside `export default`.");
  }
  let wrapped = false;
  if (imports.defineHelper && parser.eatIdent("defineConfig")) {
    if (!parser.eatPunct("(")) {
      return refuse("non-literal `defineConfig` expression.");
    }
    wrapped = true;
  }
  if (!parser.eatPunct("{")) {
    return refuse("default export must be a static object literal.");
  }
  const body = parseBody(parser, imports.presetName, options.mode);
  if (!body.ok) {
    return refuse(body.reason);
  }
  if (wrapped && !parser.eatPunct(")")) {
    return refuse("unclosed `defineConfig(...)` call.");
  }
  parser.eatPunct(";");
  if (!parser.atEnd()) {
    return refuse("it contains additional executable statements.");
  }
  return {
    comments: tokenized.comments,
    importedPath: imports.importedPath,
    ok: true,
    presetName: imports.presetName,
    settings: body.settings,
  };
};
