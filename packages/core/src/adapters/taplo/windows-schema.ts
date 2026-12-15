import path from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { nativeConfigArgs } from "./config.ts";

const Schema = z.object({
  enabled: z.boolean().optional(),
  path: z.string().optional(),
  url: z.string().optional(),
});
const Rule = z.object({
  exclude: z.array(z.string()).optional(),
  include: z.array(z.string()).optional(),
  keys: z.array(z.string()).optional(),
  schema: Schema.optional(),
});
const Config = Rule.extend({ rule: z.array(Rule).default([]) });
const uncertain = () =>
  new Error("Cannot verify this Taplo schema association on Windows");

// Taplo 0.10 compares a config glob rooted at C:/ with a URL path rooted at
// /C:/. A literal binding can be forwarded to its own validator explicitly.
// Do not substitute our own glob engine or guess between competing schemas.
const binding = (rule: z.infer<typeof Rule>, file: string) => {
  const { exclude, include, keys, schema } = rule;
  if (schema?.path === undefined && schema?.url === undefined) {
    return null;
  }
  if (
    exclude !== undefined ||
    keys !== undefined ||
    (include ?? []).some(
      (name) =>
        /[*?[\]{}\\:]/u.test(name) ||
        name
          .split("/")
          .some((part) => part === "" || part === "." || part === "..")
    )
  ) {
    throw uncertain();
  }
  if (include && !include.includes(file)) {
    return null;
  }
  if (
    schema.path === undefined ||
    schema.path === "" ||
    /^[\\/]/u.test(schema.path) ||
    schema.path.replace(/^[A-Za-z]:[\\/]/u, "").includes(":")
  ) {
    throw uncertain();
  }
  return schema.path;
};

const documentSchema = (source: string): boolean => {
  if (/^\s*#:\s*schema\b/mu.test(source)) {
    return true;
  }
  try {
    // A quoted key can spell the dollar sign with a Unicode escape.
    return Object.hasOwn(Bun.TOML.parse(source), "$schema");
  } catch {
    // Leave syntax errors to Taplo unless an override is still possible.
    return source.includes("$schema") || /\\[Uu]/u.test(source);
  }
};

export const windowsSchemaArgs = async (root: string, file: string) => {
  const [, config] = await nativeConfigArgs(root);
  if (config === undefined) {
    return [];
  }
  const table = Config.parse(Bun.TOML.parse(await Bun.file(config).text()));
  if (table.schema?.enabled === false) {
    return [];
  }
  const paths = [table, ...table.rule]
    .map((rule) => binding(rule, file))
    .filter((value) => value !== null);
  const [selected] = paths;
  if (selected === undefined) {
    return [];
  }
  if (
    paths.length > 1 ||
    table.rule.some((rule) => rule.schema?.enabled === false)
  ) {
    throw uncertain();
  }
  // --schema outranks both document directives and a top-level $schema.
  const source = await Bun.file(path.join(root, file)).text();
  if (documentSchema(source)) {
    throw uncertain();
  }
  return ["--schema", pathToFileURL(path.resolve(root, selected)).href];
};
