import { expect, test } from "bun:test";
import path from "node:path";

import { json, withFixture } from "../../core/tests/acceptance-repo.ts";
import { fakeCommand } from "../../core/tests/fake-command.ts";

const LINT_ON =
  "pilot = 0\n[markdown]\nenabled = false\n[lint]\nenabled = true\n";

/**
 * A stand-in linter that only knows how to list the files it would lint. It
 * takes every file named to it outright.
 */
const LISTER = `
const [flag, separator, ...files] = process.argv.slice(2);
if (flag === "--version") {
  console.log("Version: 1.93.0");
} else if (flag !== "--debug=files") {
  process.exit(9);
} else {
  console.log((separator === "--" ? files : ["src/a.ts", "src/extra.vue"]).join("\\n"));
}
`;

test("compare sets the linter's own file list beside the plan and writes nothing", async () => {
  await withFixture(async ({ main, emptyPath }) => {
    const linter = path.join(main.root, "node_modules/.bin/oxlint");
    await Promise.all([
      Bun.write(path.join(main.root, "ropes.toml"), LINT_ON),
      Bun.write(path.join(main.root, "src/a.ts"), "export {};\n"),
      Bun.write(path.join(main.root, "src/b.ts"), "export {};\n"),
      Bun.write(path.join(main.root, "src/extra.vue"), "<template />\n"),
      fakeCommand(linter, LISTER),
    ]);
    const before = await main.files();
    const run = (args: readonly string[]) =>
      main.rope(["compare", ...args], { path: emptyPath });

    const plain = await run([]);
    expect(plain.exitCode).toBe(1);
    expect(plain.stdout).toContain("oxlint: 1 file checked both ways.");
    expect(plain.stdout).toContain(
      "src/extra.vue  (the default `include` does not cover it)"
    );
    expect(plain.stdout).toContain("1 file only Ropes hands to oxlint:");

    const structured = await run(["--json"]);
    expect(structured.exitCode).toBe(1);
    expect(json(structured)).toMatchObject({
      compared: [
        {
          adapter: "oxlint",
          both: 1,
          ropesOnly: ["src/b.ts"],
          status: "differs",
          toolOnly: [{ path: "src/extra.vue", why: "not-included" }],
        },
      ],
    });
    expect(await main.files()).toEqual(before);
  });
});

test("compare is incomplete when a check is on and its tool cannot be asked", async () => {
  await withFixture(async ({ main, emptyPath }) => {
    await Promise.all([
      Bun.write(path.join(main.root, "ropes.toml"), LINT_ON),
      Bun.write(path.join(main.root, "src/a.ts"), "export {};\n"),
    ]);
    const ran = await main.rope(["compare"], { path: emptyPath });
    expect(ran.exitCode).toBe(2);
    expect(ran.stdout).toContain(
      "oxlint: not compared, because its own file list could not be read"
    );
  });
});

test("adoption accounts for a retained gate and refuses an omitted required check", async () => {
  await withFixture(async ({ main, emptyPath }) => {
    const linter = path.join(main.root, "node_modules/.bin/oxlint");
    await Promise.all([
      Bun.write(path.join(main.root, "ropes.toml"), LINT_ON),
      Bun.write(path.join(main.root, "src/a.ts"), "export {};\n"),
      fakeCommand(linter, LISTER),
    ]);
    const before = await main.files();
    const ready = await main.rope(
      [
        "compare",
        "src/a.ts",
        "--require-adapter",
        "oxlint",
        "--keep-gate",
        "tests",
        "--json",
      ],
      { path: emptyPath }
    );
    expect(ready.exitCode).toBe(0);
    expect(json(ready)).toMatchObject({
      adoption: [
        { name: "oxlint", status: "covered" },
        { name: "tests", status: "retained" },
      ],
    });
    const missing = await main.rope(
      ["compare", "src/a.ts", "--require-adapter", "typecheck", "--json"],
      { path: emptyPath }
    );
    expect(missing.exitCode).toBe(2);
    expect(json(missing)).toMatchObject({
      adoption: [{ name: "typecheck", status: "unconfirmed" }],
      verdict: "incomplete",
    });
    expect(await main.files()).toEqual(before);
  });
});

test("adoption options require a command unless help or version was requested", async () => {
  await withFixture(async ({ main }) => {
    for (const flag of ["--require-adapter", "--keep-gate"]) {
      const args = [flag, "oxlint"];
      const missing = await main.rope(args);
      expect(missing.exitCode).toBe(2);
      expect(missing.stderr).toContain("only for compare");
      for (const option of ["--help", "--version"]) {
        const info = await main.rope([...args, option]);
        expect(info.exitCode).toBe(0);
      }
    }
  });
});
