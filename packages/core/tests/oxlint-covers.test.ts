import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { whichLocal } from "../src/adapters/local.ts";
import { oxlintAdapter } from "../src/adapters/oxlint/adapter.ts";

const installed = whichLocal("oxlint") !== null;

const inRepo = async <T>(
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<T>
): Promise<T> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-oxlint-covers-"));
  try {
    await Promise.all(
      Object.entries(files).map(([name, text]) =>
        Bun.write(path.join(root, name), text)
      )
    );
    return await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const FILES = {
  ".oxlintrc.json": '{"ignorePatterns":["vendor"]}',
  "README.md": "# Read me\n",
  "src/a.ts": "export const a = 1;\n",
  "src/b.js": "export const b = 1;\n",
  "vendor/c.ts": "export const c = 1;\n",
};

test("the linter lists the files it would lint, after its own ignores", async () => {
  if (!installed) {
    console.warn("skipped: oxlint is not installed, so its list was not read");
    return;
  }
  await inRepo(FILES, async (root) => {
    const { covers } = oxlintAdapter();
    expect(await covers?.(root, [])).toEqual({
      files: ["src/a.ts", "src/b.js"],
      ok: true,
    });
    expect(await covers?.(root, ["src/a.ts", "vendor"])).toEqual({
      files: ["src/a.ts"],
      ok: true,
    });
  });
});

test("a name with a leading space is listed as it stands", async () => {
  if (!installed) {
    console.warn("skipped: oxlint is not installed, so its list was not read");
    return;
  }
  await inRepo({ ...FILES, " a.ts": "export const a = 1;\n" }, async (root) => {
    expect(await oxlintAdapter().covers?.(root, [" a.ts", "src/a.ts"])).toEqual(
      {
        files: [" a.ts", "src/a.ts"],
        ok: true,
      }
    );
  });
});

test("a config the linter cannot read leaves the list unread", async () => {
  if (!installed) {
    console.warn("skipped: oxlint is not installed, so its list was not read");
    return;
  }
  await inRepo({ ...FILES, ".oxlintrc.json": "{bad" }, async (root) => {
    const listed = await oxlintAdapter().covers?.(root, []);
    expect(listed).toMatchObject({ ok: false });
    expect(listed?.ok === false ? listed.reason : "").toStartWith(
      "oxlint --debug=files exited 1:"
    );
  });
});

test("a linter that is not there leaves the list unread", async () => {
  await inRepo(FILES, async (root) => {
    const { covers } = oxlintAdapter({ command: "no-such-linter" });
    expect(await covers?.(root, [])).toEqual({
      ok: false,
      reason: "no-such-linter is not installed in the repository or on PATH",
    });
  });
});
