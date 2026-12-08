#!/usr/bin/env bun
import path from "node:path";

const ENTRY = path.resolve(import.meta.dir, "../src/index.ts");
const OUTPUT = path.resolve(
  import.meta.dir,
  "../../core/presets/oxlint-plugin.mjs"
);

const HEADER = [
  "// Prebuilt self-contained Ropes Oxlint plugin.",
  "// Rebuilt from packages/oxlint-plugin/src/index.ts via `bun run build:oxlint-plugin`.",
  "",
].join("\n");

const built = await Bun.build({
  entrypoints: [ENTRY],
  format: "esm",
  minify: false,
  target: "node",
});

const [artifact] = built.outputs;
if (!built.success || artifact === undefined) {
  for (const log of built.logs) {
    process.stderr.write(`${log.message}\n`);
  }
  process.exit(1);
}

const raw = await artifact.text();
// Bun.build lowers top-level `const` bindings to `var`; restore `const` so the
// prebuilt module stays clean under strict ESM lint rules without suppressions.
const code = raw.replaceAll(/^var /gmu, "const ");
await Bun.write(OUTPUT, `${HEADER}${code}`);
process.stdout.write(`${OUTPUT}\n`);
