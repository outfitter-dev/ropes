import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { FixReportSchema } from "../../core/src/contracts/fix.ts";
import { fixtureGit, runEntry } from "../../core/tests/acceptance-repo.ts";

const cli = new URL("../src/cli.ts", import.meta.url);

const inRepo = async (
  files: Record<string, string>,
  run: (root: string) => Promise<void>
) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "rope-ts-")));
  try {
    await fixtureGit(root, "init", "--quiet");
    await Promise.all(
      Object.entries({ "README.md": "# Guide\n", ...files }).map(
        ([name, text]) => Bun.write(path.join(root, name), text)
      )
    );
    await fixtureGit(root, "add", "--all");
    await fixtureGit(root, "commit", "--quiet", "--message", "fixture");
    await run(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const TSCONFIG = '{ "compilerOptions": { "strict": true, "noEmit": true } }\n';
const SOURCE = { "src/a.ts": "export const a = 1;\n" };

test("init leaves a repository with no TypeScript as it was", async () => {
  await inRepo({}, async (root) => {
    const preview = await runEntry(cli, ["init", "--json"], root);
    const { diff } = FixReportSchema.parse(JSON.parse(preview.stdout));
    expect(diff).toContain("[markdown]");
    expect(diff).not.toContain("[lint]");
    expect(diff).not.toContain("[format]");
    expect(diff).not.toContain("[typescript]");
  });
});

test("init offers lint, format and the type check to a TypeScript repository, and says why", async () => {
  await inRepo({ ...SOURCE, "tsconfig.json": TSCONFIG }, async (root) => {
    const preview = await runEntry(cli, ["init", "--json"], root);
    const report = FixReportSchema.parse(JSON.parse(preview.stdout));
    expect(report.changed).toContain("ropes.toml");
    expect(report.changed).toContain("oxlint.config.ts");
    expect(report.changed).toContain("oxfmt.config.ts");
    expect(report.changed).not.toContain("tsconfig.json");
    expect(report.diff).toContain(
      "+# tsconfig.json is here and lint has no config, so Ropes runs it with the shared preset.\n+[lint]\n+enabled = true\n+preset = true\n"
    );
    expect(report.diff).toContain("+[format]\n+enabled = true\n+preset = true");
    expect(report.diff).toContain(
      "so Ropes runs the type check with it as it stands. Add `preset = true` to build on the shared preset.\n+[typescript]\n+enabled = true\n"
    );
    expect(report.diff).not.toContain(
      "+[typescript]\n+enabled = true\n+preset"
    );
  });
});

test("init writes nothing while the presets it offers lack their packages, and still shows the config", async () => {
  await inRepo({ ...SOURCE, "tsconfig.json": TSCONFIG }, async (root) => {
    const held = await runEntry(cli, ["init", "--yes"], root);
    expect(held.exitCode).toBe(1);
    expect(held.stdout).toContain("+++ b/ropes.toml");
    expect(held.stdout).toContain("Add ultracite 8.1.1 as a dev dependency.");
    expect(held.stdout).toContain("Add oxlint as a dev dependency.");
    expect(held.stdout).toContain("Add oxfmt as a dev dependency.");
    expect(held.stdout).toContain(
      "Nothing was written, because this setup would not end clean."
    );
    expect(await Bun.file(path.join(root, "ropes.toml")).exists()).toBe(false);
    expect(await Bun.file(path.join(root, "oxlint.config.ts")).exists()).toBe(
      false
    );
  });
});

test("init keeps the repository's own tool configs and switches the checks on", async () => {
  const own = {
    ...SOURCE,
    ".oxfmtrc.json": "{}\n",
    ".oxlintrc.json": "{}\n",
    "tsconfig.json": TSCONFIG,
  };
  await inRepo(own, async (root) => {
    const applied = await runEntry(cli, ["init", "--yes", "--json"], root);
    expect(applied.exitCode).toBe(0);
    const report = FixReportSchema.parse(JSON.parse(applied.stdout));
    expect(report.changed).not.toContain("oxlint.config.ts");
    expect(report.changed).not.toContain("oxfmt.config.ts");
    const config = await Bun.file(path.join(root, "ropes.toml")).text();
    expect(config).toContain(
      "# .oxlintrc.json is here, so Ropes runs lint with it as it stands."
    );
    expect(config).toContain("[lint]\nenabled = true\n\n");
    expect(config).toContain("[format]\nenabled = true\n\n");
    expect(config).toContain("[typescript]\nenabled = true\n");
    expect(await Bun.file(path.join(root, ".oxlintrc.json")).text()).toBe(
      "{}\n"
    );
  });
});

test("init treats a config that only mentions the preset in a comment as the repository's own", async () => {
  const own = {
    ...SOURCE,
    "oxlint.config.ts":
      "// Not built on ./.ropes/generated/presets/oxlint.ts yet.\nexport default {};\n",
    "tsconfig.json": TSCONFIG,
  };
  await inRepo(own, async (root) => {
    const preview = await runEntry(cli, ["init", "--json"], root);
    const { diff } = FixReportSchema.parse(JSON.parse(preview.stdout));
    expect(diff).toContain(
      "+# oxlint.config.ts is here, so Ropes runs lint with it as it stands."
    );
    expect(diff).toContain("+[lint]\n+enabled = true\n+\n");
  });
});

test("a file choice carried from an old tool gains the files the offered checks read", async () => {
  const carried = {
    ...SOURCE,
    ".markdownlint-cli2.jsonc": '{ "globs": ["docs/**/*.md"] }\n',
    "docs/a.md": "# A\n",
    "tsconfig.json": TSCONFIG,
  };
  await inRepo(carried, async (root) => {
    const preview = await runEntry(cli, ["init", "--json"], root);
    const { diff } = FixReportSchema.parse(JSON.parse(preview.stdout));
    expect(diff).toContain(
      "+# The files the checks switched on below read are included too."
    );
    expect(diff).toContain('"docs/**/*.md"');
    expect(diff).toContain('"**/*.ts"');
    expect(diff).not.toContain('"**/*.md"');
  });
});

test("init leaves a compiler config alone when its link to the preset is commented out", async () => {
  const own = {
    ...SOURCE,
    ".oxfmtrc.json": "{}\n",
    ".oxlintrc.json": "{}\n",
    "tsconfig.json":
      '{\n  // "extends": "./.ropes/generated/presets/tsconfig.json",\n  "compilerOptions": { "strict": true, "noEmit": true }\n}\n',
  };
  await inRepo(own, async (root) => {
    const applied = await runEntry(cli, ["init", "--yes", "--json"], root);
    expect(applied.exitCode).toBe(0);
    const report = FixReportSchema.parse(JSON.parse(applied.stdout));
    expect(report.changed).not.toContain("tsconfig.json");
    expect(await Bun.file(path.join(root, "tsconfig.json")).text()).toBe(
      own["tsconfig.json"]
    );
    const config = await Bun.file(path.join(root, "ropes.toml")).text();
    expect(config).toContain("[typescript]\nenabled = true\n");
    expect(config).not.toContain("[typescript]\nenabled = true\npreset");
  });
});

test("init does not take over a formatter config the preset's check does not read", async () => {
  const own = {
    ...SOURCE,
    ".oxlintrc.json": "{}\n",
    "oxfmt.config.mts":
      'import preset from "./.ropes/generated/presets/oxfmt.ts";\n\nexport default { ...preset };\n',
    "tsconfig.json": TSCONFIG,
  };
  await inRepo(own, async (root) => {
    const preview = await runEntry(cli, ["init", "--json"], root);
    const { changed, diff } = FixReportSchema.parse(JSON.parse(preview.stdout));
    expect(changed).not.toContain("oxfmt.config.ts");
    expect(diff).toContain(
      "+# oxfmt.config.mts is here, so Ropes runs the formatter with it as it stands."
    );
    expect(diff).toContain("+[format]\n+enabled = true\n+\n");
  });
});
