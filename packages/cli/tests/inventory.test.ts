import { expect, test } from "bun:test";
import path from "node:path";

import { InventoryReportSchema } from "../../core/src/contracts/inventory.ts";
import { json, withFixture } from "../../core/tests/acceptance-repo.ts";

test("Climb inventory keeps the declared order and separates obligations", async () => {
  await withFixture(async ({ main }) => {
    const scripts = {
      check:
        "bun run check:ropes && bun run format:check && bun run typecheck && bun run skillset:check && bun run test",
      "check:ropes": "mise exec -- rope check",
      "format:check": "oxfmt --check .",
      "skillset:check": "skillset check",
      test: "bun scripts/test.ts",
      typecheck: "bun check --no-script",
    };
    await Bun.write(
      path.join(main.root, "package.json"),
      JSON.stringify({ scripts })
    );
    const before = await main.files();
    const result = await main.rope(["inventory", "--json"]);
    expect(result.exitCode).toBe(0);
    expect(InventoryReportSchema.parse(json(result))).toEqual({
      schemaVersion: 9,
      script: "check",
      steps: [
        {
          action: "existing",
          chain: ["check", "check:ropes"],
          command: scripts["check:ropes"],
          status: "command",
        },
        {
          action: "compare",
          chain: ["check", "format:check"],
          command: scripts["format:check"],
          status: "command",
        },
        {
          action: "compare",
          chain: ["check", "typecheck"],
          command: scripts.typecheck,
          status: "command",
        },
        {
          action: "keep",
          chain: ["check", "skillset:check"],
          command: scripts["skillset:check"],
          status: "command",
        },
        {
          action: "review",
          chain: ["check", "test"],
          command: scripts.test,
          status: "command",
        },
      ],
    });
    const compared = await main.rope([
      "compare",
      "--require-adapter",
      "typecheck",
      "--json",
    ]);
    expect(compared.exitCode).toBe(2);
    expect(json(compared)).toMatchObject({
      adoption: [{ name: "typecheck", status: "unconfirmed" }],
      verdict: "incomplete",
    });
    expect(await main.files()).toEqual(before);
  });
});

test("Forge inventory exposes bootstrap, wrapper scope and hooks without executing them", async () => {
  await withFixture(async ({ main }) => {
    const scripts = {
      postquality: "touch executed",
      prequality: "test -d node_modules || ./scripts/bootstrap.sh",
      quality: "bun run rope:check && bun test ./tests",
      "rope:check":
        "bash scripts/rope-check.sh src tests qualification .github forge.json",
    };
    await Bun.write(
      path.join(main.root, "package.json"),
      JSON.stringify({ scripts })
    );
    await Bun.write(
      path.join(main.root, "scripts/rope-check.sh"),
      "touch executed\n"
    );
    const before = await main.files();
    const text = await main.rope(["inventory", "quality"]);
    expect(text.exitCode).toBe(0);
    expect(text.stdout).toContain("no coverage established");
    expect(text.stdout).toContain(
      "quality > prequality [review unresolved · opaque]"
    );
    expect(text.stdout).toContain(scripts["rope:check"]);
    expect(text.stdout).toContain("keep external");
    const report = await main.rope(["inventory", "quality", "--json"]);
    expect(json(report)).toMatchObject({
      script: "quality",
      steps: [
        { action: "review", command: scripts.prequality, status: "opaque" },
        { action: "review", command: scripts["rope:check"], status: "command" },
        { action: "keep", command: "bun test ./tests" },
        {
          action: "review",
          chain: ["quality", "postquality"],
          command: "touch executed",
        },
      ],
    });
    expect(await main.files()).toEqual(before);
  });
});

test("opaque calls cannot borrow a lint candidate or execute shell substitutions", async () => {
  await withFixture(async ({ main }) => {
    const scripts = {
      check:
        "bun run lint --fix && bun --cwd packages/app run lint --fix && bun run shell && bun run lint",
      lint: "oxlint --deny-warnings --no-ignore src tests",
      shell: 'echo "$(touch executed) && bun run lint"',
    };
    await Bun.write(
      path.join(main.root, "package.json"),
      JSON.stringify({ scripts })
    );
    const before = await main.files();
    const result = await main.rope(["inventory", "--json"]);
    expect(json(result)).toMatchObject({
      steps: [
        { action: "review", command: "bun run lint --fix", status: "opaque" },
        {
          action: "review",
          command: "bun --cwd packages/app run lint --fix",
          status: "opaque",
        },
        { action: "review", command: scripts.shell, status: "opaque" },
        { action: "compare", command: scripts.lint, status: "command" },
      ],
    });
    expect(await main.files()).toEqual(before);
  });
});

test("inventory separates checks from edits through literal plus names", async () => {
  await withFixture(async ({ main }) => {
    const edits = ["--fix", "--fix-suggestions", "--fix-dangerously", "--init"];
    const review = [
      ...edits.map((flag) => `oxlint ${flag} src`),
      "tsc --noEmit false",
      "tsc --noEmit --noEmit false",
    ];
    const compare = [
      "oxlint -- --fix",
      "tsc --noemit",
      "tsc --noEmit false --noEmit",
    ];
    const scripts = {
      "gates+all": [...review, ...compare].join(" && "),
      "lint+types": "bun run gates+all",
    };
    await Bun.write(
      path.join(main.root, "package.json"),
      JSON.stringify({ scripts })
    );
    const result = await main.rope(["inventory", "lint+types", "--json"]);
    expect(result.exitCode).toBe(0);
    expect(json(result)).toMatchObject({
      steps: [
        ...review.map((command) => ({ action: "review", command })),
        ...compare.map((command) => ({ action: "compare", command })),
      ],
    });
  });
});

test("missing, recursive and malformed definitions leave visible gaps", async () => {
  await withFixture(async ({ main }) => {
    const scripts = {
      bad: 42,
      check: "bun run absent && bun run check && bun run bad && bun test",
    };
    await Bun.write(
      path.join(main.root, "package.json"),
      JSON.stringify({ scripts })
    );
    const result = await main.rope(["inventory", "--json"]);
    expect(result.exitCode).toBe(2);
    expect(json(result)).toMatchObject({
      steps: [
        { action: "review", chain: ["check", "absent"], status: "missing" },
        { action: "review", status: "cycle" },
        { action: "review", status: "invalid" },
        { action: "keep", command: "bun test" },
      ],
    });
    const missing = await main.rope(["inventory", "absent"]);
    expect(missing.exitCode).toBe(2);
    expect(missing.stdout).toContain("missing");
  });
});

test("refuses unreadable or malformed manifests and invalid invocations", async () => {
  await withFixture(async ({ main }) => {
    const file = path.join(main.root, "package.json");
    for (const source of [
      undefined,
      "{",
      "null",
      '{"scripts":[]}',
      '{"scripts":{"check":0}}',
    ]) {
      if (source !== undefined) {
        await Bun.write(file, source);
      }
      const failed = await main.rope(["inventory", "--json"]);
      expect(failed.exitCode).toBe(2);
      expect(failed.stdout).toBe("");
      // Bun can append its own package.json parse diagnostic after the CLI exits.
      expect(JSON.parse(failed.stderr.split("\n")[0] ?? "")).toMatchObject({
        schemaVersion: 8,
      });
      expect(failed.stderr).toContain("package.json");
    }
    await Bun.write(file, JSON.stringify({ scripts: { check: "bun test" } }));
    for (const args of [
      ["check", "other"],
      ["--", "-x"],
      ["check;touch executed"],
      ["--allow-code", "config"],
      ["--strict"],
      ["--keep-gate", "tests"],
      ["--fix"],
      ["--unknown"],
    ]) {
      const failed = await main.rope(["inventory", "--json", ...args]);
      expect(failed.exitCode).toBe(2);
      expect(failed.stdout).toBe("");
      expect(JSON.parse(failed.stderr)).toMatchObject({ schemaVersion: 8 });
    }
  });
});
