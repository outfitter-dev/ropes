import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bunFmtAdapter } from "../src/adapters/bun-fmt/adapter.ts";

const inRepo = async <T>(
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<T>
): Promise<T> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-fmt-covers-"));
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
  "!odd/x.ts": "export const x = 1;\n",
  ".prettierignore": "vendor\n",
  "notes.txt": "plain\n",
  "src/a.ts": "export const a = 1;\n",
  "vendor/c.ts": "export const c = 1;\n",
};

test("the formatter lists the files it would format, after its ignore file", async () => {
  await inRepo(FILES, async (root) => {
    const { covers } = bunFmtAdapter();
    expect(await covers?.(root, [])).toEqual({
      files: ["!odd/x.ts", "src/a.ts"],
      ok: true,
    });
    expect(await covers?.(root, ["!odd", "vendor"])).toEqual({
      files: ["!odd/x.ts"],
      ok: true,
    });
  });
});

test("a formatter that is not on PATH leaves the list unread", async () => {
  await inRepo(FILES, async (root) => {
    const { covers } = bunFmtAdapter({ command: "no-such-bun" });
    expect(await covers?.(root, [])).toEqual({
      ok: false,
      reason: "no-such-bun is not on PATH",
    });
  });
});
