import { expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { biomeCssAdapter } from "../src/adapters/biome-css/adapter.ts";
import { parseBiomeCssOutput } from "../src/adapters/biome-css/output.ts";

const WORKSPACE_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const probe = await biomeCssAdapter().probe(WORKSPACE_ROOT);
const hasBiome = probe.available;

const withBiome = (name: string, body: () => Promise<void>): void => {
  if (hasBiome) {
    test(name, body);
  } else {
    test.skip(`${name} (skipped: biome is not on PATH)`, body);
  }
};

test("parseBiomeCssOutput parses diagnostics and fails closed on invalid JSON", () => {
  const parsed = parseBiomeCssOutput(
    JSON.stringify({
      diagnostics: [
        {
          category: "lint/suspicious/noDuplicateProperties",
          location: {
            end: { column: 23, line: 2 },
            path: "app/globals.css",
            start: { column: 18, line: 2 },
          },
          message: "Duplicate properties are disallowed.",
          severity: "error",
        },
        {
          category: "lint/suspicious/noEmptyBlock",
          location: {
            path: "app/globals.css",
            start: { column: 1, line: 5 },
          },
          message: "An empty block isn't allowed.",
          severity: "warning",
        },
      ],
    }),
    "/repo"
  );
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    const items = parsed.findingsByPath.get("app/globals.css") ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.severity).toBe("error");
    expect(items[1]?.severity).toBe("warning");
  }
  expect(parseBiomeCssOutput("", "/repo").ok).toBe(false);
  expect(parseBiomeCssOutput("not-json", "/repo").ok).toBe(false);
});

test("biomeCssAdapter reports missing binary as unavailable and incomplete", async () => {
  const adapter = biomeCssAdapter({ bin: "definitely-not-biome-bin" });
  const missingProbe = await adapter.probe();
  expect(missingProbe.available).toBe(false);
  const outcomes = await adapter.check({
    package: ".",
    paths: ["app/globals.css"],
    root: "/tmp",
  });
  expect(outcomes[0]?.status).toBe("incomplete");
  expect(outcomes[0]?.reason).toContain("not on PATH");
});

withBiome(
  "real biome CSS passes Tailwind v4 directives and flags CSS defects",
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), "ropes-biome-css-test-"));
    try {
      await Bun.write(
        path.join(root, "clean.css"),
        [
          '@import "tailwindcss";',
          '@source "../";',
          "@custom-variant dark (&:where(.dark, .dark *));",
          "@theme inline {",
          "  --color-brand: oklch(0.6 0.2 250);",
          "}",
          "@utility card-pad {",
          "  padding: 1rem;",
          "}",
          "@layer base {",
          "  body { @apply bg-background text-foreground; }",
          "}",
          "",
        ].join("\n")
      );
      await Bun.write(
        path.join(root, "bad.css"),
        [
          ".box { color: red; color: blue; width: 10bogus; }",
          ".empty {}",
          "",
        ].join("\n")
      );

      await symlink(
        path.join(WORKSPACE_ROOT, "node_modules"),
        path.join(root, "node_modules")
      );
      const adapter = biomeCssAdapter();
      const outcomes = await adapter.check({
        package: ".",
        paths: ["clean.css", "bad.css"],
        root,
      });
      expect(outcomes[0]?.status).toBe("passed");
      expect(outcomes[1]?.status).toBe("findings");
      expect(
        outcomes[1]?.findings.some(
          (f) => f.rule === "lint/correctness/noUnknownUnit"
        )
      ).toBe(true);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);

test("biomeCssAdapter resolves a repository-local node_modules/.bin/biome for probe and check", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-biome-local-"));
  try {
    const binDir = path.join(root, "node_modules", ".bin");
    await mkdir(binDir, { recursive: true });
    const fakeBiome = path.join(binDir, "biome");
    await Bun.write(
      fakeBiome,
      [
        "#!/bin/sh",
        'if [ "$1" = "--version" ]; then echo "Version: 2.9.99"; exit 0; fi',
        'echo \'{"summary":{"changed":0,"unchanged":1,"errors":0,"warnings":0},"diagnostics":[]}\'',
        "exit 0",
        "",
      ].join("\n")
    );
    await chmod(fakeBiome, 0o755);
    await Bun.write(path.join(root, "app.css"), ".ok { color: red; }\n");

    const adapter = biomeCssAdapter();
    expect(await adapter.probe(root)).toEqual({
      available: true,
      version: "2.9.99",
    });
    const outcomes = await adapter.check({
      package: ".",
      paths: ["app.css"],
      root,
    });
    expect(outcomes).toEqual([
      { findings: [], path: "app.css", status: "passed" },
    ]);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
