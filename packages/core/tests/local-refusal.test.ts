import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { scanBatch } from "../src/adapters/ast-grep/run.ts";
import { fakeCommand } from "./fake-command.ts";

test("a refused local rule is looked for once, not once for each file", async () => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "ropes-rf-")));
  try {
    const log = path.join(root, "starts.log");
    const binary = await fakeCommand(
      path.join(root, "engine"),
      `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, "start\\n");
console.error("Error: Cannot parse rule");
console.error("╰▻ unknown field");
process.exit(8);
`
    );
    await Bun.write(path.join(root, "rules/bad.yml"), "id: bad\n");
    const paths = ["a.ts", "b.ts", "c.ts"];
    await Promise.all(
      paths.map((file) => Bun.write(path.join(root, file), "export {};\n"))
    );
    const outcomes = await scanBatch(
      binary,
      "engine",
      { package: ".", paths, root, rules: [] },
      [{ folder: "rules", namedBy: "rules.local" }]
    );
    expect(outcomes.map((outcome) => outcome.status)).toEqual([
      "incomplete",
      "incomplete",
      "incomplete",
    ]);
    expect(JSON.stringify(outcomes[0])).toContain(
      "rules/bad.yml: unknown field"
    );
    const starts = await Bun.file(log).text();
    expect(starts.trim().split("\n")).toHaveLength(2);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
