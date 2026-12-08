import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { check, explain, fix, parsePlan, parseResult } from "../src/index.ts";
import { renderHuman } from "../src/render/human.ts";
import { renderJson, renderPlanJson } from "../src/render/json.ts";

const CLI_ENTRY = path.resolve(import.meta.dir, "../../cli/src/cli.ts");

const runCli = async (args: readonly string[], cwd: string) => {
  const proc = Bun.spawn(["bun", CLI_ENTRY, ...args], {
    cwd,
    env: { ...process.env, NO_COLOR: "1" },
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stderr, stdout };
};

const runGit = async (cwd: string, ...args: string[]) => {
  const proc = Bun.spawn(["git", "-C", cwd, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_AUTHOR_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
    },
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${code}): ${stderr}`);
  }
  return stdout.trim();
};

const makeGitRepo = async (
  files: Record<string, string>,
  branch = "main"
): Promise<string> => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-changes-"));
  await runGit(root, "init", "-b", branch);
  await Promise.all(
    Object.entries(files).map(async ([rel, content]) => {
      const full = path.join(root, rel);
      await mkdir(path.dirname(full), { recursive: true });
      await Bun.write(full, content);
    })
  );
  await runGit(root, "add", ".");
  await runGit(root, "commit", "-m", "initial");
  return root;
};

const BASE_REPO = {
  "README.md": "# Demo\n",
  "package.json": JSON.stringify({ name: "demo", private: true }, null, 2),
  "ropes.toml": `pilot = 0

[typescript]
enabled = true

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = false
`,
  "src/app.ts": `import { greet } from "./lib.ts";\n\nexport const message: string = greet("world");\n`,
  "src/lib.ts": `export const greet = (name: string): string => \`hello \${name}\`;\n`,
  "tsconfig.json": JSON.stringify(
    {
      compilerOptions: {
        allowImportingTsExtensions: true,
        module: "esnext",
        moduleResolution: "bundler",
        noEmit: true,
        strict: true,
        target: "esnext",
      },
      include: ["src/**/*.ts"],
    },
    null,
    2
  ),
};

test("empty diff never falls through to workspace scan", async () => {
  const root = await makeGitRepo(BASE_REPO);
  try {
    const explained = await explain({
      changes: "uncommitted",
      cwd: root,
      paths: [],
    });
    expect(explained.ok).toBe(true);
    if (!explained.ok) {
      return;
    }
    const parsed = parsePlan(JSON.parse(renderPlanJson(explained.value.plan)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const wire = parsed.value;
    expect(wire.selection.kind).toBe("changes");
    if (wire.selection.kind === "changes") {
      expect(wire.selection.empty).toBe(true);
      expect(wire.selection.paths).toEqual([]);
      expect(wire.selection.baseRevision).toMatch(/^[0-9a-f]{40}$/u);
    }
    expect(wire.paths).toEqual([]);
    expect(wire.batches).toEqual([]);

    const checked = await check({
      changes: "uncommitted",
      cwd: root,
      paths: [],
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) {
      return;
    }
    expect(checked.value.outcome).toBe("clean");
    expect(checked.value.steps).toEqual([]);
    expect(renderHuman(checked.value)).toContain(
      "Partial scope (--changes=uncommitted"
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("changed export expands program-scope bun-check to catch broken unchanged importer", async () => {
  const root = await makeGitRepo(BASE_REPO);
  try {
    await Bun.write(
      path.join(root, "src/lib.ts"),
      `export const greet = (name: number): string => \`hello \${name}\`;\n`
    );
    const checked = await check({
      changes: "uncommitted",
      cwd: root,
      paths: [],
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) {
      return;
    }
    const parsed = parseResult(JSON.parse(renderJson(checked.value)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const decoded = parsed.value;
    expect(decoded.outcome).toBe("findings");
    expect(decoded.plan.selection.kind).toBe("changes");
    if (decoded.plan.selection.kind === "changes") {
      expect(decoded.plan.selection.paths).toEqual(["src/lib.ts"]);
      expect(decoded.plan.selection.expandedAdapters).toEqual(["bun-check"]);
    }
    const appFindings = decoded.steps.flatMap((step) =>
      step.path === "src/app.ts" ? step.findings : []
    );
    expect(appFindings.length).toBeGreaterThan(0);
    expect(decoded.notices?.join("\n")).toContain(
      "expanded program-scope adapters"
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("delete-only diff records deletion and expands program-scope adapter to catch broken importer", async () => {
  const root = await makeGitRepo(BASE_REPO);
  try {
    await rm(path.join(root, "src/lib.ts"));
    const checked = await check({
      changes: "uncommitted",
      cwd: root,
      paths: [],
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) {
      return;
    }
    expect(checked.value.outcome).toBe("findings");
    expect(checked.value.plan.selection.kind).toBe("changes");
    if (checked.value.plan.selection.kind === "changes") {
      expect(checked.value.plan.selection.paths).toEqual([]);
      expect(checked.value.plan.selection.deleted).toEqual(["src/lib.ts"]);
      expect(checked.value.plan.selection.empty).toBeUndefined();
      expect(checked.value.plan.selection.expandedAdapters).toEqual([
        "bun-check",
      ]);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("renames and untracked files are captured accurately", async () => {
  const root = await makeGitRepo(BASE_REPO);
  try {
    await runGit(root, "mv", "src/lib.ts", "src/helper.ts");
    await Bun.write(
      path.join(root, "src/untracked.ts"),
      "export const x = 1;\n"
    );
    const explained = await explain({
      changes: "uncommitted",
      cwd: root,
      paths: [],
    });
    expect(explained.ok).toBe(true);
    if (!explained.ok) {
      return;
    }
    expect(explained.value.plan.selection.kind).toBe("changes");
    if (explained.value.plan.selection.kind === "changes") {
      expect(explained.value.plan.selection.renamed).toEqual([
        { from: "src/lib.ts", to: "src/helper.ts" },
      ]);
      expect(explained.value.plan.selection.paths).toEqual([
        "src/helper.ts",
        "src/untracked.ts",
      ]);
    }
    // Staged excludes untracked files
    const staged = await explain({ changes: "staged", cwd: root, paths: [] });
    expect(staged.ok).toBe(true);
    if (staged.ok && staged.value.plan.selection.kind === "changes") {
      expect(staged.value.plan.selection.paths).toEqual(["src/helper.ts"]);
      expect(staged.value.plan.selection.readsWorktreeBytes).toBe(true);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("staged split index/worktree edits disclose worktree bytes and fix preserves .git/index", async () => {
  const root = await makeGitRepo({
    "notes.md": "# Hello\n",
    "ropes.toml": `pilot = 0

[lint]
enabled = false

[format]
enabled = false

[markdown]
enabled = true
preset = false
`,
  });
  try {
    await Bun.write(path.join(root, "notes.md"), "# Staged clean\n");
    await runGit(root, "add", "notes.md");
    // Now dirty worktree with a markdown formatting error (split index vs worktree)
    await Bun.write(path.join(root, "notes.md"), "# Worktree trailing   \n");
    const indexBefore = await readFile(path.join(root, ".git/index"));

    const checked = await check({ changes: "staged", cwd: root, paths: [] });
    expect(checked.ok).toBe(true);
    if (!checked.ok) {
      return;
    }
    expect(checked.value.outcome).toBe("findings");
    expect(checked.value.plan.selection.kind).toBe("changes");
    if (checked.value.plan.selection.kind === "changes") {
      expect(checked.value.plan.selection.readsWorktreeBytes).toBe(true);
    }
    expect(checked.value.notices?.join("\n")).toContain(
      "working-tree file contents"
    );

    const fixed = await fix({ changes: "staged", cwd: root, paths: [] });
    expect(fixed.ok).toBe(true);
    if (!fixed.ok) {
      return;
    }
    expect(fixed.value.changed).toEqual(["notes.md"]);
    const indexAfter = await readFile(path.join(root, ".git/index"));
    expect(indexAfter).toEqual(indexBefore);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("pr selector works on branch and detached HEAD, and fails clearly when base is missing", async () => {
  const root = await makeGitRepo(BASE_REPO, "main");
  try {
    await runGit(root, "checkout", "-b", "feat/demo");
    await Bun.write(path.join(root, "README.md"), "# Updated\n");
    await runGit(root, "add", "README.md");
    await runGit(root, "commit", "-m", "update readme");

    const onBranch = await explain({ changes: "pr", cwd: root, paths: [] });
    expect(onBranch.ok).toBe(true);
    if (onBranch.ok && onBranch.value.plan.selection.kind === "changes") {
      expect(onBranch.value.plan.selection.paths).toEqual(["README.md"]);
      // Only markdown changed, so bun-check should NOT expand
      expect(onBranch.value.plan.selection.expandedAdapters).toBeUndefined();
    }

    // Detached HEAD still resolves against main
    await runGit(root, "checkout", "--detach", "HEAD");
    const detached = await explain({ changes: "pr", cwd: root, paths: [] });
    expect(detached.ok).toBe(true);
    if (detached.ok && detached.value.plan.selection.kind === "changes") {
      expect(detached.value.plan.selection.paths).toEqual(["README.md"]);
    }

    // Explicit rev-range works too
    const range = await explain({
      changes: "HEAD~1..HEAD",
      cwd: root,
      paths: [],
    });
    expect(range.ok).toBe(true);
    if (range.ok && range.value.plan.selection.kind === "changes") {
      expect(range.value.plan.selection.paths).toEqual(["README.md"]);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }

  // Missing trunk branch exits with error
  const noTrunk = await makeGitRepo(BASE_REPO, "solo-feature");
  try {
    const missing = await explain({ changes: "pr", cwd: noTrunk, paths: [] });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toContain("trunk base branch");
    }
  } finally {
    await rm(noTrunk, { force: true, recursive: true });
  }
});

test("non-Git (pure jj) workspace fails clearly with exit code 2", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ropes-pure-jj-"));
  try {
    await mkdir(path.join(root, ".jj"), { recursive: true });
    await Bun.write(
      path.join(root, "ropes.toml"),
      "pilot = 0\n[lint]\nenabled = false\n"
    );
    const res = await runCli(["check", "--changes", "--json"], root);
    expect(res.exitCode).toBe(2);
    expect(res.stderr).toContain("requires a Git repository");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("CLI accepts bare --changes and rejects incompatible combinations", async () => {
  const root = await makeGitRepo(BASE_REPO);
  try {
    const bare = await runCli(["check", "--changes", "--json"], root);
    expect(bare.exitCode).toBe(0);
    const parsed = parseResult(JSON.parse(bare.stdout));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.plan.selection.kind).toBe("changes");
    if (parsed.value.plan.selection.kind === "changes") {
      expect(parsed.value.plan.selection.selector).toBe("uncommitted");
      expect(parsed.value.plan.selection.empty).toBe(true);
    }

    const withPath = await runCli(["check", "--changes", "README.md"], root);
    expect(withPath.exitCode).toBe(2);
    expect(withPath.stderr).toContain("cannot be combined with explicit paths");

    const badVerb = await runCli(["doctor", "--changes"], root);
    expect(badVerb.exitCode).toBe(2);
    expect(badVerb.stderr).toContain("only for explain, check, and fix");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
