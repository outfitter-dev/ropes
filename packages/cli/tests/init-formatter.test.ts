import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { FixReportSchema } from "../../core/src/contracts/fix.ts";
import { fixtureGit, runEntry } from "../../core/tests/acceptance-repo.ts";

const cli = new URL("../src/cli.ts", import.meta.url);

/** What `init` previews for a TypeScript repository that also holds `files`. */
const preview = async (files: Record<string, string>) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "rope-if-")));
  try {
    await fixtureGit(root, "init", "--quiet");
    await Promise.all(
      Object.entries({
        ".oxlintrc.json": "{}\n",
        "src/a.ts": "export const a = 1;\n",
        "tsconfig.json": '{ "compilerOptions": { "noEmit": true } }\n',
        ...files,
      }).map(([name, text]) => Bun.write(path.join(root, name), text))
    );
    await fixtureGit(root, "add", "--all");
    await fixtureGit(root, "commit", "--quiet", "--message", "fixture");
    const run = await runEntry(cli, ["init", "--json"], root);
    return FixReportSchema.parse(JSON.parse(run.stdout));
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const FMT = "[fmt]\nprintWidth = 100\n";
const INSTALL = '[install]\nlinker = "isolated"\n';

test.each(["bunfig.toml", ".bunfig.toml"])(
  "init keeps a formatter configured in %s",
  async (file) => {
    const { changed, diff } = await preview({ [file]: `${INSTALL}\n${FMT}` });
    expect(changed).toContain("ropes.toml");
    expect(changed).not.toContain("oxfmt.config.ts");
    expect(diff).toContain(
      `+# ${file} has a [fmt] table, so Ropes runs the formatter with it as it stands.\n+[format]\n+enabled = true\n+\n`
    );
  }
);

test.each([
  ["a bunfig with no formatter table", { "bunfig.toml": INSTALL }],
  [
    "a formatter table in the bunfig Bun does not read",
    { ".bunfig.toml": FMT, "bunfig.toml": INSTALL },
  ],
  ["a bunfig whose fmt key is not a table", { "bunfig.toml": "fmt = false\n" }],
])("init offers the shared formatter preset for %s", async (_name, files) => {
  const { changed, diff } = await preview(files);
  expect(changed).toContain("oxfmt.config.ts");
  expect(diff).toContain("+[format]\n+enabled = true\n+preset = true");
});

test("init names the formatter's own config file ahead of the bunfig table", async () => {
  const { diff } = await preview({
    ".oxfmtrc.json": "{}\n",
    "bunfig.toml": FMT,
  });
  expect(diff).toContain(
    "+# .oxfmtrc.json is here, so Ropes runs the formatter with it as it stands."
  );
});
