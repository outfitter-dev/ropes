import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { CompareReportSchema } from "../src/contracts/compare.ts";
import { checkoutAt, fixtureGit } from "./acceptance-repo.ts";
import type { Checkout } from "./acceptance-repo.ts";

const policy = `pilot = 0

[compare.allow-code.reviewed-docs.markdownlint]
extensions = ["rules/no-todo.cjs"]
`;
const rule = `module.exports = {
  names: ["no-todo"],
  description: "No TODO",
  tags: ["local"],
  parser: "none",
  function: (params, report) => {
    params.lines.forEach((line, index) => {
      if (line.includes("TODO")) report({ lineNumber: index + 1 });
    });
  },
};
`;

/** Runs one case in its own repository, or says why it could not. */
const withNamedRule = async (
  run: (named: {
    compare: (...args: string[]) => ReturnType<Checkout["rope"]>;
    files: Checkout["files"];
    root: string;
    runner: string;
  }) => Promise<void>
): Promise<void> => {
  const bin = path.resolve(import.meta.dir, "../../../node_modules/.bin");
  const search = [Bun.env.PATH, bin].join(path.delimiter);
  if (
    Bun.which("node") === null ||
    Bun.which("rumdl") === null ||
    Bun.which("markdownlint-cli2", { PATH: bin }) === null
  ) {
    console.warn(
      "skipped: named comparison requires Node, rumdl and the installed markdownlint-cli2"
    );
    return;
  }
  const root = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-named-"))
  );
  try {
    await fixtureGit(root, "init", "--quiet");
    const repo = checkoutAt(root);
    const compare = (...args: string[]) =>
      repo.rope(["compare", "README.md", ...args], { path: search });
    const runner = path.join(root, ".markdownlint-cli2.jsonc");
    await Bun.write(path.join(root, "ropes.toml"), policy);
    await Bun.write(path.join(root, "README.md"), "# Title\n\nTODO later\n");
    await Bun.write(path.join(root, "rules/no-todo.cjs"), rule);
    await Bun.write(runner, '{"customRules":["./rules/no-todo.cjs"]}');
    await run({ compare, files: repo.files, root, runner });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

test("compare refuses custom rules that nobody named", async () => {
  await withNamedRule(async ({ compare, files, root, runner }) => {
    const before = await files();
    const noFlag = await compare("--json");
    expect(noFlag.exitCode).toBe(2);
    expect(
      CompareReportSchema.parse(JSON.parse(noFlag.stdout)).allowedCode
    ).toBeUndefined();
    const typo = await compare("--allow-code", "unknown");
    expect(typo.exitCode).toBe(2);
    expect(typo.stderr).toContain(
      "config, extensions, markdownlint, reviewed-docs"
    );
    expect(await files()).toEqual(before);

    await Bun.write(
      path.join(root, "rules/other.cjs"),
      'throw new Error("must stay unloaded");'
    );
    await Bun.write(
      runner,
      '{"customRules":["./rules/no-todo.cjs","./rules/other.cjs"]}'
    );
    const denied = await compare("--allow-code=reviewed-docs", "--json");
    const refusal = CompareReportSchema.parse(JSON.parse(denied.stdout));
    expect(denied.exitCode).toBe(2);
    expect(refusal.verdict).toBe("incomplete");
    const entry = refusal.findings.find(
      (item) => item.replaces === "markdownlint"
    );
    expect(entry?.reason).toContain("rules/other.cjs");
    expect(entry?.ranCode).toBeUndefined();
  });
}, 30_000);

test("compare runs a named custom rule and retains its findings", async () => {
  await withNamedRule(async ({ compare, files }) => {
    const before = await files();
    const allowed = await compare("--allow-code", "reviewed-docs", "--json");
    const report = CompareReportSchema.parse(JSON.parse(allowed.stdout));
    expect(allowed.exitCode).toBe(1);
    expect(report.allowedCode).toEqual(["reviewed-docs"]);
    const found = report.findings.find(
      (item) => item.replaces === "markdownlint"
    );
    expect(found).toMatchObject({
      ranCode: [{ file: "rules/no-todo.cjs", kind: "extensions" }],
      replacedOnly: [{ line: 3, path: "README.md", rule: "NO-TODO" }],
    });
    const plain = await compare("--allow-code=reviewed-docs");
    expect(plain.stdout).toContain("--allow-code=reviewed-docs");
    expect(plain.stdout).toContain(
      "rules/no-todo.cjs  (extensions, for markdownlint)"
    );
    expect(await files()).toEqual(before);
  });
}, 30_000);
