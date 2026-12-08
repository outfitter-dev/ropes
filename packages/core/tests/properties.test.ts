import { expect, test } from "bun:test";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  array,
  assert,
  boolean,
  constantFrom,
  property,
  record,
  sample,
  stringMatching,
  tuple,
  uniqueArray,
} from "fast-check";

import type { AdapterDescriptor } from "../src/adapters/adapter.ts";
import { bunFmtAdapter } from "../src/adapters/bun-fmt/adapter.ts";
import { DEFAULT_CONFIG } from "../src/contracts/config.ts";
import type { ConfigOverride, RopesConfig } from "../src/contracts/config.ts";
import type { PolicyValue } from "../src/contracts/plan.ts";
import { resolvePlan } from "../src/policy/resolve.ts";

const DESCRIPTORS: readonly AdapterDescriptor[] = [
  {
    enabledBy: "lint.enabled",
    extensions: [".ts"],
    id: "lint-a",
    platforms: ["darwin", "linux", "win32"],
    tool: "lint-a",
    unit: "file",
    versionRange: "*",
    writes: true,
  },
  {
    enabledBy: "format.enabled",
    extensions: [".ts"],
    id: "fmt-a",
    platforms: ["darwin", "linux", "win32"],
    tool: "fmt-a",
    unit: "file",
    versionRange: "*",
    writes: true,
  },
];

const segmentArb = stringMatching(/^[a-z]{1,6}$/u);
const pathArb = tuple(segmentArb, segmentArb).map(
  ([dir, name]) => `${dir}/${name}.ts`
);

const setting = (key: string, value: boolean): PolicyValue => ({
  key,
  source: { file: "ropes.toml", key, kind: "file" },
  value,
});

const configWith = (
  settings: readonly PolicyValue[],
  overrides: readonly ConfigOverride[] = []
): RopesConfig => ({
  ...DEFAULT_CONFIG,
  file: "ropes.toml",
  include: {
    source: { file: "ropes.toml", key: "include", kind: "file" },
    value: ["**/*.ts"],
  },
  overrides,
  settings,
});

test("resolvePlan is deterministic for identical ordered inputs", () => {
  assert(
    property(
      uniqueArray(pathArb, { maxLength: 8, minLength: 1 }),
      boolean(),
      boolean(),
      (paths, lintEnabled, formatEnabled) => {
        const config = configWith([
          setting("lint.enabled", lintEnabled),
          setting("format.enabled", formatEnabled),
        ]);
        const input = {
          config,
          descriptors: DESCRIPTORS,
          packages: [],
          paths,
          root: "/virtual/repo",
          selection: { kind: "workspace" as const },
        };
        const first = resolvePlan(input);
        const second = resolvePlan(input);
        expect(second).toEqual(first);
      }
    ),
    { numRuns: 40 }
  );
});

test("override precedence follows last matching override wins", () => {
  assert(
    property(
      segmentArb,
      segmentArb,
      array(
        record({
          enabled: boolean(),
          matches: boolean(),
        }),
        { maxLength: 6, minLength: 1 }
      ),
      (dir, file, specs) => {
        const target = `${dir}/${file}.ts`;
        const overrides: ConfigOverride[] = specs.map((spec, index) => ({
          paths: [spec.matches ? `${dir}/**/*.ts` : `unmatched-${dir}/**/*.ts`],
          settings: [
            {
              key: "lint.enabled",
              source: {
                file: "ropes.toml",
                key: `overrides[${index}].lint.enabled`,
                kind: "file",
              },
              value: spec.enabled,
            },
          ],
        }));
        const plan = resolvePlan({
          config: configWith([setting("lint.enabled", true)], overrides),
          descriptors: DESCRIPTORS,
          packages: [],
          paths: [target],
          root: "/virtual/repo",
          selection: { kind: "workspace" },
        });
        let expected = true;
        for (const spec of specs) {
          if (spec.matches) {
            expected = spec.enabled;
          }
        }
        const planned = plan.paths.find((entry) => entry.path === target);
        expect(planned).toBeDefined();
        const runsLint =
          planned?.steps.some((step) => step.adapter === "lint-a") ?? false;
        expect(runsLint).toBe(expected);
      }
    ),
    { numRuns: 60 }
  );
});

test("fix settlement holds idempotently: fix(fix(x)) === fix(x)", async () => {
  const adapter = bunFmtAdapter();
  const dir = await mkdtemp(path.join(tmpdir(), "ropes-prop-fix-"));
  try {
    await symlink(
      path.resolve(import.meta.dir, "../../../node_modules"),
      path.join(dir, "node_modules")
    );
    const identArb = stringMatching(/^[a-z]{1,6}$/u);
    const spacesArb = stringMatching(/^ {0,4}$/u);
    const quoteArb = constantFrom("'", '"');
    const semiArb = constantFrom("", ";");
    const samples = sample(
      tuple(
        array(tuple(identArb, spacesArb, quoteArb, identArb, semiArb), {
          maxLength: 4,
          minLength: 1,
        }),
        constantFrom("\n", "\r\n", "")
      ),
      20
    );
    const paths: string[] = [];
    await Promise.all(
      samples.map(async ([decls, eol], index) => {
        const rel = `sample-${index}.ts`;
        paths.push(rel);
        const lines = decls.map(
          ([name, sp, quote, val, semi], i) =>
            `${sp}export const v_${name}_${i}${sp}=${sp}${quote}${val}${quote}${semi}`
        );
        await Bun.write(path.join(dir, rel), `${lines.join("\n")}${eol}`);
      })
    );
    const input = { package: "", paths, root: dir };
    await adapter.fix(input);
    const afterFirst = await Promise.all(
      paths.map((rel) => Bun.file(path.join(dir, rel)).text())
    );
    await adapter.fix(input);
    const afterSecond = await Promise.all(
      paths.map((rel) => Bun.file(path.join(dir, rel)).text())
    );
    expect(afterSecond).toEqual(afterFirst);
    const checked = await adapter.check(input);
    expect(checked.every((outcome) => outcome.status === "passed")).toBe(true);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
