import { expect, test } from "bun:test";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Glob } from "bun";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

const ENGINE_FOLDER = /^adapters\/(?<engine>[^/]+)\//u;
const MIGRATION_FOLDER =
  /^adapters\/(?<engine>[^/]+)\/migrate\/(?<from>[^/]+)\//u;

interface Source {
  readonly file: string;
  readonly layer: string;
  readonly text: string;
}

const read = async (file: string): Promise<Source> => {
  const text = await Bun.file(`${SRC}${file}`).text();
  return {
    file,
    layer: file.includes("/") ? (file.split("/")[0] ?? "") : "",
    text,
  };
};

const files = await Array.fromAsync(
  new Glob("**/*.ts").scan({ cwd: SRC }),
  (file) => file.replaceAll(path.sep, "/")
);
const sources = await Promise.all(files.toSorted().map(read));

// Import-boundary assertions (layer direction, pure-layer I/O bans, node:util
// confinement, adapter folder isolation, and core/cli package isolation) are
// enforced by `[tools.oxlint]` in `ropes.toml` and verified by
// `boundaries-oxlint.test.ts`. The three checks below remain tests because they
// inspect dynamic directory layout and non-import comments/string literals.

test("only the registry and an engine's own folder mention the engine", () => {
  const engines = new Set(
    sources.flatMap((source) => {
      const engine = ENGINE_FOLDER.exec(source.file)?.groups?.engine;
      return engine === undefined ? [] : [engine];
    })
  );
  const offenders = [...engines].flatMap((engine) =>
    sources
      .filter(
        (source) =>
          source.file !== "adapters/registry.ts" &&
          !source.file.startsWith(`adapters/${engine}/`) &&
          source.text.toLowerCase().includes(engine)
      )
      .map((source) => `${source.file} mentions ${engine}`)
  );
  expect(offenders).toEqual([]);
});

test("only the adapter that takes over from a tool mentions that tool", () => {
  const taken = sources.flatMap((source) => {
    const found = MIGRATION_FOLDER.exec(source.file)?.groups;
    return found?.engine === undefined || found.from === undefined
      ? []
      : [{ engine: found.engine, from: found.from }];
  });
  expect(taken.length).toBeGreaterThan(0);
  const offenders = taken.flatMap(({ engine, from }) =>
    sources
      .filter(
        (source) =>
          !source.file.startsWith(`adapters/${engine}/`) &&
          source.text.toLowerCase().includes(from)
      )
      .map((source) => `${source.file} mentions ${from}`)
  );
  expect([...new Set(offenders)]).toEqual([]);
});

test("the layout has the layers the boundary rules describe", () => {
  const layers = new Set(sources.map((source) => source.layer));
  for (const layer of [
    "adapters",
    "commands",
    "contracts",
    "policy",
    "render",
    "runner",
  ]) {
    expect(layers.has(layer)).toBe(true);
  }
});

test("rope uses core through its package exports and imports only allowed packages", async () => {
  const IMPORT = /from\s+"(?<specifier>[^"]+)"/gu;
  const cliPackage = new URL("../../cli/", import.meta.url);
  const cliRoot = new URL("src/", cliPackage);
  const cliSources = await Array.fromAsync(
    new Glob("**/*.ts").scan({ cwd: fileURLToPath(cliRoot) }),
    (file) => file.replaceAll(path.sep, "/")
  );
  const importsByFile = await Promise.all(
    cliSources.map(async (file) => {
      const url = new URL(file, cliRoot);
      const text = await Bun.file(url).text();
      const imports = [...text.matchAll(IMPORT)].map(
        (match) => match.groups?.specifier ?? ""
      );
      return { imports, url };
    })
  );
  expect(importsByFile.flatMap(({ imports }) => imports)).toContain(
    "@ropes/core"
  );
  expect(
    importsByFile.flatMap(({ imports, url }) =>
      imports.filter((specifier) =>
        specifier.startsWith(".")
          ? !new URL(specifier, url).href.startsWith(cliPackage.href)
          : ![
              "jq-wasm/inline",
              "node:util",
              "@ropes/core",
              "@ropes/core/render",
            ].includes(specifier)
      )
    )
  ).toEqual([]);
});
