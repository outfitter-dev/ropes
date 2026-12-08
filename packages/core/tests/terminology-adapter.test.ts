import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { adaptersFor } from "../src/adapters/registry.ts";
import { runCheck } from "../src/commands/check.ts";

const initRepo = async (
  files: Readonly<Record<string, string | Uint8Array>>,
  body: (root: string) => Promise<void>
): Promise<void> => {
  const root = await mkdtemp(path.join(tmpdir(), "ropes-term-"));
  try {
    await Promise.all(
      Object.entries(files).map(async ([rel, content]) => {
        const full = path.join(root, rel);
        await mkdir(path.dirname(full), { recursive: true });
        await Bun.write(full, content);
      })
    );
    const git = (args: readonly string[]) =>
      Bun.spawnSync(["git", "-C", root, ...args], {
        env: {
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_AUTHOR_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          PATH: process.env.PATH,
        },
      });
    git(["init", "--quiet"]);
    git(["add", "."]);
    git(["commit", "--quiet", "-m", "init"]);
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("[terminology] catches retired terms across .ts, .md, .toml, and tracked filenames with stale-allowance checks", async () => {
  await initRepo(
    {
      "assets/logo.bin": new Uint8Array([0, 1, 2, 102, 111, 111, 0]),
      "docs/guide.md": "# Guide\n\nStill mentions oldbrand here.\n",
      "docs/history.md": "# History\n\nFormerly called oldbrand in 2024.\n",
      "notes/oldbrand-notes.txt": "clean body\n",
      "ropes.toml": [
        "pilot = 0",
        'include = ["**/*"]',
        "[markdown]",
        "enabled = false",
        "preset = false",
        "[toml]",
        "enabled = false",
        "[terminology]",
        'exclude_files = ["ropes.toml"]',
        "[[terminology.rules]]",
        'id = "retired-brand"',
        'term = "oldbrand"',
        'replacement = "newbrand"',
        'allow_files = ["scripts/allow.json"]',
        "",
      ].join("\n"),
      "scripts/allow.json": JSON.stringify(
        {
          "docs/history.md": {
            lines: [
              "Formerly called oldbrand in 2024.",
              "Unused historical line with oldbrand.",
            ],
            reason: "Historical migration note",
          },
          "docs/removed.md": {
            lines: ["Removed file oldbrand line."],
            reason: "Deleted file allowance",
          },
        },
        null,
        2
      ),
      "settings.toml": 'title = "oldbrand"\n',
      "src/index.ts": 'export const name = "OldBrand";\n',
    },
    async (root) => {
      const checked = await runCheck(
        { cwd: root, paths: [] },
        { adapters: adaptersFor }
      );
      expect(checked.ok).toBe(true);
      if (!checked.ok) {
        return;
      }
      expect(checked.value.outcome).toBe("findings");
      const findings = checked.value.steps.flatMap((step) => step.findings);
      const byPath = new Map<string, string[]>();
      for (const finding of findings) {
        const list = byPath.get(finding.path) ?? [];
        list.push(`${finding.rule}:${finding.message}`);
        byPath.set(finding.path, list);
      }
      expect(byPath.get("src/index.ts")?.[0]).toContain("retired-brand");
      expect(byPath.get("docs/guide.md")?.[0]).toContain('Use "newbrand"');
      expect(byPath.get("settings.toml")?.[0]).toContain("retired-brand");
      expect(byPath.get("notes/oldbrand-notes.txt")?.[0]).toContain(
        "retired-brand/path"
      );
      expect(byPath.get("docs/history.md")).toHaveLength(1);
      expect(byPath.get("docs/history.md")?.[0]).toContain("stale-allowance");
      expect(byPath.get("scripts/allow.json")?.[0]).toContain(
        'allowed file "docs/removed.md" does not exist'
      );
      expect(byPath.get("assets/logo.bin")).toBeUndefined();
      expect(byPath.get("ropes.toml")).toBeUndefined();
    }
  );
});

test("[terminology] fails closed as incomplete on missing allow_files or invalid regex pattern", async () => {
  await initRepo(
    {
      "notes.txt": "hello\n",
      "ropes.toml": [
        "pilot = 0",
        'include = ["notes.txt"]',
        "[markdown]",
        "enabled = false",
        "preset = false",
        "[toml]",
        "enabled = false",
        "[terminology]",
        "[[terminology.rules]]",
        'term = "oldbrand"',
        'allow_files = ["missing.json"]',
        "",
      ].join("\n"),
    },
    async (root) => {
      const checked = await runCheck(
        { cwd: root, paths: [] },
        { adapters: adaptersFor }
      );
      expect(checked.ok).toBe(true);
      if (checked.ok) {
        expect(checked.value.outcome).toBe("incomplete");
        const termStep = checked.value.steps.find(
          (step) => step.adapter === "terminology"
        );
        expect(termStep?.reason).toContain("missing.json");
      }
    }
  );
});

test("default scope with [terminology] scans dotfiles like .gitignore and retired filenames", async () => {
  await initRepo(
    {
      ".gitignore": "# retired legacytool cache\n.cache/\n",
      "legacytool.txt": "plain text\n",
      "ropes.toml": [
        "pilot = 0",
        "[terminology]",
        "enabled = true",
        "[[terminology.rules]]",
        'id = "retired-legacytool"',
        'term = "legacytool"',
        'replacement = "ropes"',
        "match_paths = true",
        "",
      ].join("\n"),
    },
    async (root) => {
      const checked = await runCheck(
        { cwd: root, paths: [] },
        { adapters: adaptersFor }
      );
      expect(checked.ok).toBe(true);
      if (checked.ok) {
        expect(checked.value.outcome).toBe("findings");
        const flagged = checked.value.steps
          .filter(
            (step) =>
              step.adapter === "terminology" && step.status === "findings"
          )
          .map((step) => step.path)
          .toSorted();
        expect(flagged).toEqual([".gitignore", "legacytool.txt"]);
      }
    }
  );
});
