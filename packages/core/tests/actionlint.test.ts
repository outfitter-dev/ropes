import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { actionlintAdapter } from "../src/adapters/actionlint/adapter.ts";
import { parseActionlintOutput } from "../src/adapters/actionlint/output.ts";

const probe = await actionlintAdapter().probe();
const hasActionlint = probe.available;

const withActionlint = (name: string, body: () => Promise<void>): void => {
  if (hasActionlint) {
    test(name, body);
  } else {
    test.skip(
      `${name} (skipped: ${probe.reason ?? "actionlint unavailable"})`,
      body
    );
  }
};

test("parseActionlintOutput parses findings, clean output, and fails closed on malformed JSON", () => {
  expect(parseActionlintOutput("", "/repo")).toEqual({
    findingsByPath: new Map(),
    ok: true,
  });

  const parsed = parseActionlintOutput(
    JSON.stringify([
      {
        column: 14,
        end_column: 25,
        filepath: ".github/workflows/ci.yml",
        kind: "runner-label",
        line: 5,
        message: 'label "bogus" is unknown',
      },
      {
        column: 9,
        filepath: ".github/workflows/ci.yml",
        kind: "shellcheck",
        line: 7,
        message: "SC2086: Double quote to prevent globbing",
      },
    ]),
    "/repo"
  );
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    const items = parsed.findingsByPath.get(".github/workflows/ci.yml") ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.rule).toBe("runner-label");
    expect(items[1]?.rule).toBe("shellcheck");
  }

  expect(parseActionlintOutput("not json", "/repo").ok).toBe(false);
  expect(parseActionlintOutput('{"wrong":true}', "/repo").ok).toBe(false);
});

test("actionlintAdapter reports missing binary as unavailable and incomplete", async () => {
  const adapter = actionlintAdapter({ bin: "definitely-not-actionlint-bin" });
  const probed = await adapter.probe();
  expect(probed.available).toBe(false);
  const outcomes = await adapter.check({
    package: ".",
    paths: [".github/workflows/ci.yml"],
    root: "/tmp",
  });
  expect(outcomes[0]?.status).toBe("incomplete");
  expect(outcomes[0]?.reason).toContain("not on PATH");
});

withActionlint(
  "real actionlint reports clean workflows, catches runner/shellcheck findings, and fails closed on bad config",
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), "ropes-actionlint-"));
    try {
      const wfDir = path.join(root, ".github/workflows");
      await mkdir(path.join(root, ".git"), { recursive: true });
      await mkdir(wfDir, { recursive: true });
      await Bun.write(
        path.join(wfDir, "clean.yml"),
        [
          "name: Clean",
          "on: push",
          "jobs:",
          "  check:",
          "    runs-on: ubuntu-latest",
          "    steps:",
          '      - run: echo "ok"',
          "",
        ].join("\n")
      );
      await Bun.write(
        path.join(wfDir, "bad.yml"),
        [
          "name: Bad",
          "on: push",
          "jobs:",
          "  check:",
          "    runs-on: bogus-runner",
          "    steps:",
          "      - run: echo $FOO",
          "",
        ].join("\n")
      );

      const adapter = actionlintAdapter();
      const outcomes = await adapter.check({
        package: ".",
        paths: [".github/workflows/clean.yml", ".github/workflows/bad.yml"],
        root,
      });
      expect(outcomes[0]?.status).toBe("passed");
      expect(outcomes[1]?.status).toBe("findings");
      expect(outcomes[1]?.findings.some((f) => f.rule === "runner-label")).toBe(
        true
      );

      await Bun.write(
        path.join(root, ".github/actionlint.yaml"),
        "self-hosted-runner: [invalid\n"
      );
      const broken = await adapter.check({
        package: ".",
        paths: [".github/workflows/clean.yml"],
        root,
      });
      expect(broken[0]?.status).toBe("incomplete");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
);
