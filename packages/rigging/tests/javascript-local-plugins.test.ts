import { expect, test } from "bun:test";

import { inspectJavaScript } from "../src/javascript.ts";
import type { SourceFile } from "../src/types.ts";

const entry = "tooling/plugin/index.js";
const config = (content: string, path = "oxlint.config.ts"): SourceFile => ({
  content,
  path,
});
const declaration = '{name:"local",specifier:"./tooling/plugin/index.js"}';
const fixtures = (): SourceFile[] => [
  {
    content:
      'import rule from "./rule.js"; export default {meta:{name:"original"},rules:{example:rule}};',
    path: entry,
  },
  {
    content:
      'export default {create(context){context.report({message:"Example"}); return {};}};',
    path: "tooling/plugin/rule.js",
  },
];
const inspect = (content: string, path?: string) =>
  inspectJavaScript([...fixtures(), config(content, path)]);

test("discovers local declaration under its configured namespace and source locations", () => {
  const result = inspect(
    `import {defineConfig as define} from "oxlint"; export default define({extends:[base],jsPlugins:[${declaration}]});`
  );
  expect(result.findings).toEqual([]);
  expect(result.rules).toMatchObject([
    {
      configuration: { path: "oxlint.config.ts" },
      diagnosticStatus: "present",
      examples: [],
      id: "local/example",
      registration: { path: entry },
      source: { path: "tooling/plugin/rule.js" },
    },
  ]);
  expect(result.rules[0]?.limitations).toContain(
    "The local plugin configuration is a declaration. Effective enablement, inheritance and file matching have not been established."
  );
});

test("removal, unrelated targets and escaping paths supply no registration", () => {
  for (const plugin of [
    "",
    '{name:"local",specifier:"./unrelated.js"}',
    '{name:"local",specifier:"../outside.js"}',
    '{name:"local",specifier:"/absolute.js"}',
    '{name:"local",specifier:"package/plugin"}',
  ]) {
    expect(inspect(`export default {jsPlugins:[${plugin}]};`).rules).toEqual(
      []
    );
  }
  expect(
    inspect(`export default {jsPlugins:[${declaration}]};`, "unrelated.ts")
      .rules
  ).toEqual([]);
});

test("ambiguous config properties and dynamic wrappers stay undiscovered", () => {
  for (const content of [
    `export default {jsPlugins:[${declaration}],...other};`,
    `export default {jsPlugins:[${declaration}],jsPlugins:[]};`,
    `export default {jsPlugins:[{...other,${declaration.slice(1, -1)}}]};`,
    `export default {jsPlugins:[{name:"local",name:"other",specifier:"./tooling/plugin/index.js"}]};`,
    `export default wrap({jsPlugins:[${declaration}]});`,
    `import {defineConfig} from "elsewhere"; export default defineConfig({jsPlugins:[${declaration}]});`,
    `import type {defineConfig} from "oxlint"; export default defineConfig({jsPlugins:[${declaration}]});`,
  ]) {
    expect(inspect(content).rules).toEqual([]);
  }
});

test("nested configuration resolves the plugin from its own directory", () => {
  const result = inspect(
    'export default {jsPlugins:[{name:"nested",specifier:"../tooling/plugin/index.js"}]};',
    "config/oxlint.config.js"
  );
  expect(result.rules.map((rule) => rule.id)).toEqual(["nested/example"]);
});

test("ambiguous plugin registrations supply no rule evidence", () => {
  for (const plugin of [
    "export default {rules:{example:rule},...other};",
    "export default {rules:{example:rule,...other}};",
    "export default {rules:{example:rule},rules:{}};",
    "export default {rules:{example:rule,example:other}};",
  ]) {
    const files = fixtures().map((file) =>
      file.path === entry
        ? { ...file, content: `import rule from "./rule.js"; ${plugin}` }
        : file
    );
    expect(
      inspectJavaScript([
        ...files,
        config(`export default {jsPlugins:[${declaration}]};`),
      ]).rules
    ).toEqual([]);
  }
});

test("earlier type-only or unrelated bindings do not hide the imported wrapper", () => {
  const result = inspect(
    `import {type OxlintConfig} from "oxlint"; import {defineConfig as define} from "oxlint"; export default define({jsPlugins:[${declaration}]});`
  );
  expect(result.rules.map((rule) => rule.id)).toEqual(["local/example"]);
});

test("local and published discovery preserve evidence without duplicate diagnostics", () => {
  const files: SourceFile[] = [
    ...fixtures().map((file) => ({
      ...file,
      content: file.content.replace('message:"Example"', 'message:""'),
    })),
    {
      content:
        '{"name":"example","exports":{"./oxlint":"./tooling/plugin/index.js"}}',
      path: "package.json",
    },
    config(
      `export default {jsPlugins:[{name:"original",specifier:"./tooling/plugin/index.js"}]};`
    ),
  ];
  const result = inspectJavaScript(files);
  expect(result.rules).toHaveLength(2);
  expect(
    result.rules.filter((rule) => rule.configuration !== undefined)
  ).toHaveLength(1);
  expect(result.findings).toHaveLength(1);
});

test("terminal control aliases and CommonJS config files remain outside discovery", () => {
  for (const name of [
    "local\u001B[2J",
    "local\nforge",
    "local\u009B2J",
    "local\u202Eforge",
  ]) {
    expect(
      inspect(
        `export default {jsPlugins:[{name:${JSON.stringify(name)},specifier:"./tooling/plugin/index.js"}]};`
      ).rules
    ).toEqual([]);
  }
  expect(inspect(`export = {jsPlugins:[${declaration}]};`).rules).toEqual([]);
  expect(
    inspect(
      `import {defineConfig} from "oxlint"; export = defineConfig({jsPlugins:[${declaration}]});`
    ).rules
  ).toEqual([]);
  expect(
    inspect(
      `module.exports = {jsPlugins:[${declaration}]};`,
      "oxlint.config.cjs"
    ).rules
  ).toEqual([]);
});
