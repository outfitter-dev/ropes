import path from "node:path";

import ts from "typescript-parser";

import { checkedRunner } from "./javascript-assertions.ts";
import {
  callName,
  constants,
  imported,
  location,
  parseSource,
} from "./javascript-ast.ts";
import { configEnables } from "./javascript-config.ts";
import { statementContexts } from "./javascript-contexts.ts";
import { harnessCall, remap } from "./javascript-harness-calls.ts";
import type { ExampleEvidence, PluginRule } from "./javascript-types.ts";
import { stringValue } from "./javascript-values.ts";
import type { SourceFile } from "./types.ts";

const examplesIn = (
  file: SourceFile,
  byPath: Map<string, SourceFile>,
  rule: PluginRule
): ExampleEvidence[] => {
  const source = parseSource(file);
  const copier = imported(source, "node:fs", "cpSync");
  const spawn = imported(source, "node:child_process", "spawnSync");
  const pathName = imported(source, "node:path", "default");
  if (copier === undefined || spawn === undefined || pathName === undefined) {
    return [];
  }
  const values = constants(source);
  const strings = new Map<string, string>();
  // A temporary destination is only an identity for following source copies.
  const temp = imported(source, "node:fs", "mkdtempSync");
  for (const [name, value] of values) {
    if (callName(value, temp)) {
      strings.set(name, `@temporary/${name}`);
    }
  }
  const contexts = statementContexts(source, {
    directory: path.posix.dirname(file.path),
    pathName,
    strings,
    values,
  });
  const copies = new Map<string, string>();
  const runner = checkedRunner(source, spawn);
  const examples: ExampleEvidence[] = [];
  for (const { statement, statements, context } of contexts) {
    if (
      ts.isExpressionStatement(statement) &&
      callName(statement.expression, copier)
    ) {
      const [from, to] = statement.expression.arguments.map((argument) =>
        stringValue(argument, context)
      );
      if (from !== undefined && to !== undefined) {
        copies.set(to, remap(from, copies));
      }
    }
    const call = harnessCall(statement, statements, context, {
      rule: rule.id,
      runner,
      spawn,
    });
    if (call === undefined) {
      continue;
    }
    const config = byPath.get(remap(call.config, copies));
    const generated = path.posix.join(call.directory, call.fixture);
    const relative = path.posix.relative(
      path.posix.dirname(call.config),
      generated
    );
    if (!configEnables(config, rule, relative)) {
      continue;
    }
    const fixture = remap(generated, copies);
    if (
      path.posix.isAbsolute(fixture) ||
      fixture === ".." ||
      fixture.startsWith("../") ||
      fixture.startsWith("@temporary/")
    ) {
      continue;
    }
    if (!copies.has(generated) && !byPath.has(fixture)) {
      continue;
    }
    examples.push({
      fixture,
      kind: call.kind,
      location: location(file, call.call),
      present: byPath.has(fixture),
    });
  }
  return examples;
};

/** Recognize literal copy/run/table declarations without loading target modules. */
export const harnessExamples = (
  files: SourceFile[],
  rule: PluginRule
): ExampleEvidence[] => {
  const byPath = new Map(files.map((file) => [file.path, file]));
  return files
    .filter((file) => /\.[cm]?[jt]s$/u.test(file.path))
    .flatMap((file) => examplesIn(file, byPath, rule));
};
