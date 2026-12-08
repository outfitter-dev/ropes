import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bunCheckAdapter } from "../src/adapters/bun-check/adapter.ts";

/** The repository's own options, which do not allow a `.ts` import path. */
const OWN = JSON.stringify({
  compilerOptions: { module: "Preserve", noEmit: true, strict: true },
});

const KEPT = { from: "tool.config.ts", to: ".ropes/generated/presets/tool.ts" };

const onPath = Bun.which("bun") !== null;

const check = async (config: string) => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-kept-"));
  try {
    await Promise.all(
      Object.entries({
        ".ropes/generated/presets/tool.ts": "export default { a: 1 };\n",
        "other.ts": "export default { b: 2 };\n",
        "tool.config.ts": config,
        "tsconfig.json": OWN,
      }).map(([name, text]) => Bun.write(path.join(root, name), text))
    );
    const paths = ["tool.config.ts"];
    const run = (keptImports: readonly (typeof KEPT)[]) =>
      bunCheckAdapter({ keptImports }).check({ package: ".", paths, root });
    return { plain: await run([]), told: await run([KEPT]) };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("the import Ropes requires is not an error where the options forbid its spelling", async () => {
  if (!onPath) {
    console.warn("skipped: bun is not on PATH, so the type check did not run");
    return;
  }
  const { plain, told } = await check(
    'import preset from "./.ropes/generated/presets/tool.ts";\n\nexport default { ...preset };\n'
  );
  expect(plain[0]?.findings.map((finding) => finding.rule)).toEqual(["TS5097"]);
  expect(told).toEqual([
    { findings: [], path: "tool.config.ts", status: "passed" },
  ]);
});

test("the same error on another import, and any other error, stays", async () => {
  if (!onPath) {
    console.warn("skipped: bun is not on PATH, so the type check did not run");
    return;
  }
  const { told } = await check(
    'import preset from "./.ropes/generated/presets/tool.ts";\nimport other from "./other.ts";\n\nexport const wrong: number = "one";\nexport default { ...preset, ...other };\n'
  );
  expect(told[0]?.status).toBe("findings");
  expect(
    told[0]?.findings.map((finding) => [finding.rule, finding.range.start.line])
  ).toEqual([
    ["TS5097", 2],
    ["TS2322", 4],
  ]);
});

test("a second import on the line of the required one keeps its error", async () => {
  if (!onPath) {
    console.warn("skipped: bun is not on PATH, so the type check did not run");
    return;
  }
  const { told } = await check(
    'import preset from "./.ropes/generated/presets/tool.ts"; import other from "./other.ts";\n\nexport default { ...preset, ...other };\n'
  );
  expect(
    told[0]?.findings.map((finding) => [
      finding.rule,
      finding.range.start.column,
    ])
  ).toEqual([["TS5097", 76]]);
});

test("a path that only starts like the required one keeps its error", async () => {
  if (!onPath) {
    console.warn("skipped: bun is not on PATH, so the type check did not run");
    return;
  }
  const { told } = await check(
    `import other from "./.ropes/generated/presets/tool.ts'/../../../../other.ts";\n\nexport default { ...other };\n`
  );
  expect(told[0]?.findings.map((finding) => finding.rule)).toEqual(["TS5097"]);
});

test("the required import is found after a line break only the compiler counts", async () => {
  if (!onPath) {
    console.warn("skipped: bun is not on PATH, so the type check did not run");
    return;
  }
  const { told } = await check(
    'const s = 1;\u2028import preset from "./.ropes/generated/presets/tool.ts";\n\nexport default { ...preset, s };\n'
  );
  expect(told).toEqual([
    { findings: [], path: "tool.config.ts", status: "passed" },
  ]);
});
