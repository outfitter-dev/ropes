import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { localBin } from "../../../tests/local-bin.ts";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const OXLINT_BIN = localBin(REPO_ROOT, "oxlint");
const PLUGIN_PATH = path.join(
  REPO_ROOT,
  "packages/core/presets/oxlint-plugin.mjs"
);

export const withOxlint = (name: string, body: () => Promise<void>): void => {
  if (OXLINT_BIN.available) {
    test(name, body);
  } else {
    test.skip(`${name} (${OXLINT_BIN.reason})`, body);
  }
};

export const lintFiles = async (
  config: Record<string, unknown>,
  files: Readonly<Record<string, string>>
): Promise<{
  readonly diagnostics: readonly {
    readonly code: string;
    readonly filename: string;
    readonly message: string;
  }[];
  readonly exitCode: number;
}> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-subproc-"));
  try {
    await Bun.write(
      path.join(root, ".oxlintrc.json"),
      JSON.stringify({ jsPlugins: [PLUGIN_PATH], ...config }, null, 2)
    );
    await Promise.all(
      Object.entries(files).map(async ([rel, content]) => {
        const full = path.join(root, rel);
        await mkdir(path.dirname(full), { recursive: true });
        await Bun.write(full, content);
      })
    );
    const proc = Bun.spawn(
      [
        OXLINT_BIN.command,
        "-c",
        ".oxlintrc.json",
        "--format",
        "json",
        ...Object.keys(files),
      ],
      { cwd: root, stderr: "pipe", stdout: "pipe" }
    );
    const [stdout, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      proc.exited,
    ]);
    const parsed: unknown = JSON.parse(stdout);
    const diagnostics =
      typeof parsed === "object" &&
      parsed !== null &&
      "diagnostics" in parsed &&
      Array.isArray(parsed.diagnostics)
        ? parsed.diagnostics
            .filter(
              (
                item
              ): item is { code: string; filename: string; message: string } =>
                typeof item === "object" &&
                item !== null &&
                "code" in item &&
                "filename" in item &&
                "message" in item
            )
            .map((item) => ({
              code: item.code,
              filename: item.filename,
              message: item.message,
            }))
        : [];
    return { diagnostics, exitCode };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

export const expectReports = async (
  config: Record<string, unknown>,
  invalid: Readonly<Record<string, string>>,
  clean: Readonly<Record<string, string>>
): Promise<void> => {
  const result = await lintFiles(config, { ...invalid, ...clean });
  expect(result.exitCode).toBe(1);
  expect(
    result.diagnostics.map((d) => path.basename(d.filename)).toSorted()
  ).toEqual(Object.keys(invalid).toSorted());
};
