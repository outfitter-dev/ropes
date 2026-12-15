import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { taploAdapter } from "../src/adapters/taplo/adapter.ts";
import { fakeCommand } from "./fake-command.ts";
import { checkOne } from "./one-file.ts";

/**
 * Stands in for an engine that lints the file and exits 0, and only says
 * which files it read from its `from`th start on. It counts its starts.
 */
const QUIET = "quiet";

/**
 * Stands in for an engine that finds a schema problem and exits 1, and only
 * names the check that failed from its `from`th start on.
 */
const UNNAMED = "unnamed";

const portableEngine = (root: string, unnamed: boolean): string => `
const startsFile = ${JSON.stringify(path.join(root, "starts"))};
const fromFile = ${JSON.stringify(path.join(root, "from"))};
const starts = Number(await Bun.file(startsFile).text()) + 1;
await Bun.write(startsFile, String(starts));
const from = Number(await Bun.file(fromFile).text());
const file = Bun.argv.at(-1) ?? "";
const collection = \` INFO taplo:files: found files total=1 excluded=0 files=["\${file}"] cwd="\${process.cwd()}"\`;
if (${unnamed}) {
  console.error(collection);
  console.error("error: 'nope' was unexpected");
  console.error(\`  ┌─ \${file}:1:1\`);
  if (starts >= from) {
    console.error(\`ERROR taplo:lint_files: invalid file error=schema validation failed path="\${file}"\`);
  }
  process.exit(1);
}
if (starts >= from) console.error(collection);
`;

const run = async (
  from: number,
  engine: typeof QUIET | typeof UNNAMED = QUIET
) => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-quiet-"));
  try {
    const command = await fakeCommand(
      path.join(root, "engine"),
      portableEngine(root, engine === UNNAMED)
    );
    await Promise.all([
      Bun.write(path.join(root, "starts"), "0"),
      Bun.write(path.join(root, "from"), String(from)),
      Bun.write(path.join(root, "a.toml"), "a = 1\n"),
    ]);
    const outcome = await checkOne(taploAdapter({ command }), {
      path: "a.toml",
      root,
    });
    const starts = Number(await Bun.file(path.join(root, "starts")).text());
    return { outcome, starts };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("an engine that says what it read is started once", async () => {
  const { outcome, starts } = await run(1);
  expect(outcome.status).toBe("passed");
  expect(starts).toBe(1);
});

test("an engine that ran without saying what it read is asked again", async () => {
  const { outcome, starts } = await run(3);
  expect(outcome.status).toBe("passed");
  expect(starts).toBe(3);
});

test("an engine that never says what it read is incomplete, not passed", async () => {
  const { outcome, starts } = await run(13);
  expect(outcome).toMatchObject({
    reason:
      "taplo did not say which files it read in 12 starts: it printed nothing",
    status: "incomplete",
  });
  expect(starts).toBe(12);
});

test("an engine that did not name the check that failed is asked again", async () => {
  const { outcome, starts } = await run(2, UNNAMED);
  expect(outcome.status).toBe("findings");
  expect(outcome.findings.map((finding) => finding.rule)).toEqual(["schema"]);
  expect(starts).toBe(2);
});

test("an engine that never names the check is incomplete, not a guess", async () => {
  const { outcome, starts } = await run(13, UNNAMED);
  expect(outcome).toMatchObject({
    reason: "taplo ran, but it did not say which check failed",
    status: "incomplete",
  });
  expect(starts).toBe(12);
});
