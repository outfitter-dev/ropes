import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bunFmtAdapter } from "../src/adapters/bun-fmt/adapter.ts";
import { bunConfigFlag } from "../src/adapters/bun-fmt/bunfig.ts";
import { discoveryLimit } from "../src/adapters/bun-fmt/fact-config.ts";
import { readFacts } from "../src/adapters/bun-fmt/facts.ts";

test("ancestor bunfig.toml [fmt] ignorePatterns never hides files in a nested repository", async () => {
  const parent = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-fmt-ancestor-"))
  );
  try {
    await Bun.write(
      path.join(parent, "bunfig.toml"),
      '[fmt]\nignorePatterns = [".repos/"]\n'
    );
    await Bun.write(path.join(parent, ".gitignore"), ".repos/\n");

    const adapter = bunFmtAdapter();
    const cases = [
      {
        bunfigFile: undefined,
        bunfigText: undefined,
        expectedCovered: ["src/a.ts"],
        name: "no-bunfig",
      },
      {
        bunfigFile: "bunfig.toml",
        bunfigText: '[install]\nlinker = "isolated"\n',
        expectedCovered: ["bunfig.toml", "src/a.ts"],
        name: "install-only-bunfig",
      },
      {
        bunfigFile: "bunfig.toml",
        bunfigText: '[fmt]\nignorePatterns = ["skip.ts"]\n',
        expectedCovered: ["bunfig.toml", "src/a.ts"],
        name: "local-fmt-bunfig",
      },
      {
        bunfigFile: ".bunfig.toml",
        bunfigText: '[fmt]\nignorePatterns = ["skip.ts"]\n',
        expectedCovered: [".bunfig.toml", "src/a.ts"],
        name: "local-dot-bunfig",
      },
    ] as const;

    await Promise.all(
      cases.map(async (entry) => {
        const nested = path.join(parent, ".repos", entry.name);
        await Bun.write(
          path.join(nested, "src/a.ts"),
          "export const a  =  1\n"
        );
        if (entry.name.startsWith("local-")) {
          await Bun.write(
            path.join(nested, "skip.ts"),
            "export const skip  =  1\n"
          );
        }
        if (entry.bunfigFile !== undefined && entry.bunfigText !== undefined) {
          await Bun.write(
            path.join(nested, entry.bunfigFile),
            entry.bunfigText
          );
        }
        expect(await adapter.covers?.(nested, [])).toEqual({
          files: [...entry.expectedCovered],
          ok: true,
        });
        const checked = await adapter.check({
          package: ".",
          paths: ["src/a.ts"],
          root: nested,
        });
        expect(checked).toMatchObject([
          {
            findings: [{ fixable: true, rule: "format", source: "bun-fmt" }],
            path: "src/a.ts",
            status: "findings",
          },
        ]);
        const fixed = await adapter.fix({
          package: ".",
          paths: ["src/a.ts"],
          root: nested,
        });
        expect(fixed).toEqual([
          { findings: [], path: "src/a.ts", status: "fixed" },
        ]);
      })
    );
  } finally {
    await rm(parent, { force: true, recursive: true });
  }
});

test("readFacts and discoveryLimit isolate ancestor bunfig.toml while guarding local .bunfig.toml", async () => {
  const parent = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-fmt-facts-anc-"))
  );
  try {
    // Ancestor preload & [fmt] must never leak or trigger preflight refusal in nested repos.
    await Bun.write(
      path.join(parent, "bunfig.toml"),
      'preload = ["./parent-preload.ts"]\n[fmt]\nprintWidth = 77\nignorePatterns = [".repos/"]\n'
    );

    const noBunfig = path.join(parent, ".repos", "no-bunfig");
    await Bun.write(
      path.join(noBunfig, ".oxfmtrc.json"),
      '{"printWidth":100}\n'
    );
    await Bun.write(path.join(noBunfig, "a.ts"), "const a = 1;\n");
    expect(await readFacts(process.execPath, noBunfig, ["a.ts"])).toMatchObject(
      {
        facts: [{ file: ".oxfmtrc.json", path: "a.ts", value: 100 }],
        ok: true,
      }
    );

    const installOnly = path.join(parent, ".repos", "install-only");
    await Bun.write(
      path.join(installOnly, "bunfig.toml"),
      '[install]\nlinker = "isolated"\n'
    );
    await Bun.write(
      path.join(installOnly, ".oxfmtrc.json"),
      '{"printWidth":100}\n'
    );
    await Bun.write(path.join(installOnly, "a.ts"), "const a = 1;\n");
    expect(
      await readFacts(process.execPath, installOnly, ["a.ts"])
    ).toMatchObject({
      facts: [{ file: ".oxfmtrc.json", path: "a.ts", value: 100 }],
      ok: true,
    });

    const localDotUnsafe = path.join(parent, ".repos", "dot-unsafe");
    await Bun.write(
      path.join(localDotUnsafe, ".bunfig.toml"),
      'preload = ["./evil.ts"]\n'
    );
    await Bun.write(path.join(localDotUnsafe, "a.ts"), "const a = 1;\n");
    const limit = await discoveryLimit(localDotUnsafe, ["a.ts"], []);
    expect(limit).toContain(".bunfig.toml");

    // Relative root resolves to an absolute --config path.
    const flag = await bunConfigFlag(path.relative(process.cwd(), installOnly));
    expect(flag).toBe(`--config=${path.join(installOnly, "bunfig.toml")}`);
  } finally {
    await rm(parent, { force: true, recursive: true });
  }
});
