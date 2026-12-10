import path from "node:path";

import ts from "typescript-parser";

import type { SourceFile } from "./types.ts";

export const testFile = (name: string): boolean =>
  /(?:^|\/)(?:__tests__|tests?|fixtures?|__fixtures__|mocks?|__mocks__)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)(?:fixtures?|test[-.]?(?:utils|helpers)|mocks?)\.[cm]?[jt]sx?$/iu.test(
    name
  );

/** Build symbols from supplied source data only; never read config or load modules. */
export const fixtureProgram = (files: readonly SourceFile[]) => {
  const sources = new Map(
    files
      .filter((file) => /\.[cm]?[jt]sx?$/iu.test(file.path))
      .map((file) => [
        path.posix.resolve("/rigging", file.path),
        ts.createSourceFile(
          path.posix.resolve("/rigging", file.path),
          file.content,
          ts.ScriptTarget.Latest,
          true
        ),
      ])
  );
  const directories = new Set<string>();
  for (const name of sources.keys()) {
    let directory = path.posix.dirname(name);
    while (directory !== "/") {
      directories.add(directory);
      directory = path.posix.dirname(directory);
    }
  }
  const host: ts.CompilerHost = {
    directoryExists: (name) => directories.has(name),
    fileExists: (name) => sources.has(name),
    getCanonicalFileName: (name) => name,
    getCurrentDirectory: () => "/rigging",
    getDefaultLibFileName: () => "",
    getNewLine: () => "\n",
    getSourceFile: (name) => sources.get(name),
    readFile: (name) => sources.get(name)?.text,
    useCaseSensitiveFileNames: () => true,
    writeFile: () => {
      // This read-only program never emits files.
    },
  };
  const program = ts.createProgram(
    [...sources.keys()],
    {
      allowJs: true,
      checkJs: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noLib: true,
      noResolve: false,
      target: ts.ScriptTarget.Latest,
    },
    host
  );
  return {
    checker: program.getTypeChecker(),
    program,
    sources: [...sources.values()],
  };
};
