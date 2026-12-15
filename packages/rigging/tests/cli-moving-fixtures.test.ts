import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const cli = path.resolve(import.meta.dir, "../src/cli.ts");

test("moving-fixture evidence is opt-in, advisory, reproducible and read-only", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rigging-moving-"));
  await mkdir(path.join(root, "src"));
  const source = "export const LIMIT = 10;\n";
  await writeFile(path.join(root, "src/policy.ts"), source);
  await writeFile(
    path.join(root, "policy.test.ts"),
    `import { LIMIT } from './src/policy';
const fixture = LIMIT + 1;
expect(1).toBe(LIMIT);
`
  );
  const run = (...args: string[]) =>
    Bun.spawnSync([process.execPath, cli, root, ...args]);
  const baseline = run("--audit-brief");
  const opted = run("--audit-brief", "--moving-fixtures");
  expect(baseline.exitCode).toBe(0);
  expect(opted.exitCode).toBe(0);
  const ordinary: unknown = JSON.parse(baseline.stdout.toString());
  expect(ordinary).not.toHaveProperty("movingFixtures");
  const evidence: unknown = JSON.parse(opted.stdout.toString());
  expect(evidence).toMatchObject({
    movingFixtures: [
      {
        expression: "LIMIT + 1",
        producers: [{ identifier: "LIMIT", path: "src/policy.ts" }],
      },
      { expression: "LIMIT", kind: "derived-expectation" },
    ],
    totalFindings: 0,
  });
  expect(run("--moving-fixtures").exitCode).toBe(2);
  expect(run("--json", "--moving-fixtures").exitCode).toBe(2);
  expect(run("--audit-brief", "--moving-fixtures").stdout.toString()).toBe(
    opted.stdout.toString()
  );
  expect(
    run("--audit-brief-md", "--moving-fixtures").stdout.toString()
  ).toContain("LIMIT at src/policy.ts:1:14");
  expect(run("--json").stdout.toString()).not.toContain("movingFixtures");
  expect(await readFile(path.join(root, "src/policy.ts"), "utf-8")).toBe(
    source
  );
});
