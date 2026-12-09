import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type {
  CodemodEngineInput,
  CodemodOccurrence,
  CodemodReport,
} from "../../contracts/codemod.ts";
import { CODEMOD_SCHEMA_VERSION } from "../../contracts/codemod.ts";
import { exec } from "../exec.ts";
import { diffPair, isRegularWritable } from "./codemod-diff.ts";
import { incompleteReport, scanRule } from "./codemod-scan.ts";

const SG_CONFIGS = ["sgconfig.yml", "sgconfig.yaml"] as const;

const parseUtilDirs = (text: string): readonly string[] => {
  try {
    const parsed: unknown = Bun.YAML.parse(text);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("utilDirs" in parsed) ||
      !Array.isArray(parsed.utilDirs)
    ) {
      return [];
    }
    return parsed.utilDirs.filter(
      (entry): entry is string => typeof entry === "string" && entry !== ""
    );
  } catch {
    return [];
  }
};

const stageProjectConfig = async (
  root: string,
  scratch: string
): Promise<void> => {
  const exists = await Promise.all(
    SG_CONFIGS.map((name) => Bun.file(path.join(root, name)).exists())
  );
  const name = SG_CONFIGS.find((_, index) => exists[index] === true);
  if (name === undefined) {
    return;
  }
  const text = await Bun.file(path.join(root, name)).text();
  await Bun.write(path.join(scratch, name), text);
  const copies: Promise<void>[] = [];
  for (const rel of parseUtilDirs(text)) {
    if (path.isAbsolute(rel)) {
      continue;
    }
    const from = path.resolve(root, rel);
    const fromRel = path.relative(root, from);
    if (
      fromRel === ".." ||
      fromRel.startsWith(`..${path.sep}`) ||
      path.isAbsolute(fromRel)
    ) {
      continue;
    }
    const dest = path.resolve(scratch, fromRel);
    copies.push(
      cp(from, dest, { recursive: true }).catch(() => {
        // Ignore missing utility directory; ast-grep will report if required.
      })
    );
  }
  await Promise.all(copies);
};

const runDryPreview = async (
  binary: string,
  input: CodemodEngineInput,
  rulePath: string,
  occurrences: readonly CodemodOccurrence[]
): Promise<CodemodReport> => {
  const fixableFiles = [
    ...new Set(
      occurrences.filter((item) => item.fixable).map((item) => item.file)
    ),
  ].toSorted();
  if (fixableFiles.length === 0) {
    return {
      changed: [],
      matched: occurrences.length,
      mode: "dry-run",
      occurrences,
      outcome: "clean",
      remaining: occurrences.length,
      ruleFile: input.ruleFile,
      schemaVersion: CODEMOD_SCHEMA_VERSION,
      skipped: occurrences.length,
      transformed: 0,
    };
  }
  const safetyChecks = await Promise.all(
    fixableFiles.map(async (file) => ({
      file,
      safe: await isRegularWritable(input.root, file),
    }))
  );
  const unsafe = safetyChecks.find((item) => !item.safe);
  if (unsafe !== undefined) {
    return incompleteReport(
      input,
      `cannot preview "${unsafe.file}": expected a regular file inside the repository without links`
    );
  }
  const scratch = await mkdtemp(path.join(tmpdir(), "ropes-codemod-dry-"));
  try {
    await stageProjectConfig(input.root, scratch);
    const originals = new Map<string, string>();
    await Promise.all(
      fixableFiles.map(async (file) => {
        const text = await Bun.file(path.join(input.root, file)).text();
        originals.set(file, text);
        const dest = path.resolve(scratch, file);
        const rel = path.relative(scratch, dest);
        if (
          rel === ".." ||
          rel.startsWith(`..${path.sep}`) ||
          path.isAbsolute(rel)
        ) {
          throw new Error(`unsafe scratch destination for "${file}"`);
        }
        await mkdir(path.dirname(dest), { recursive: true });
        await Bun.write(dest, text);
      })
    );
    const updated = await exec(
      [
        binary,
        "scan",
        "--rule",
        rulePath,
        "--update-all",
        "--",
        ...fixableFiles,
      ],
      scratch
    );
    if (updated.exitCode > 1) {
      return incompleteReport(
        input,
        updated.stderr.trim() || `codemod preview exited ${updated.exitCode}`
      );
    }
    const diffs: string[] = [];
    const changed: string[] = [];
    const afterTexts = await Promise.all(
      fixableFiles.map(async (file) => ({
        after: await Bun.file(path.join(scratch, file)).text(),
        file,
      }))
    );
    for (const { after, file } of afterTexts) {
      const before = originals.get(file) ?? "";
      if (before !== after) {
        changed.push(file);
        diffs.push(diffPair(file, before, after));
      }
    }
    const afterScan = await scanRule(binary, scratch, rulePath, fixableFiles);
    if (!afterScan.ok) {
      return incompleteReport(input, afterScan.reason);
    }
    const fixableSet = new Set(fixableFiles);
    const untouchedRemaining = occurrences.filter(
      (item) => !fixableSet.has(item.file)
    ).length;
    const remaining = afterScan.occurrences.length + untouchedRemaining;
    const transformed = Math.max(0, occurrences.length - remaining);
    return {
      changed,
      ...(diffs.length === 0 ? {} : { diff: diffs.join("\n") }),
      matched: occurrences.length,
      mode: "dry-run",
      occurrences,
      outcome: "clean",
      remaining,
      ruleFile: input.ruleFile,
      schemaVersion: CODEMOD_SCHEMA_VERSION,
      skipped: remaining,
      transformed,
    };
  } finally {
    await rm(scratch, { force: true, recursive: true }).catch(() => {
      // Best-effort cleanup of dry-run scratch directory.
    });
  }
};

/** Executes a deterministic syntax-tree codemod in `dry-run`, `apply`, or `audit` mode. */
export const createAstCodemodEngine =
  (customBin?: string) =>
  async (input: CodemodEngineInput): Promise<CodemodReport> => {
    const binary = customBin ?? Bun.which("ast-grep") ?? "ast-grep";
    const rulePath = path.resolve(input.root, input.ruleFile);
    if (!(await Bun.file(rulePath).exists())) {
      return incompleteReport(
        input,
        `codemod rule file "${input.ruleFile}" does not exist`
      );
    }
    const scanned = await scanRule(binary, input.root, rulePath, input.paths);
    if (!scanned.ok) {
      return incompleteReport(input, scanned.reason);
    }
    const { occurrences } = scanned;
    if (input.mode === "audit") {
      return {
        changed: [],
        matched: occurrences.length,
        mode: "audit",
        occurrences,
        outcome: occurrences.length === 0 ? "clean" : "findings",
        remaining: occurrences.length,
        ruleFile: input.ruleFile,
        schemaVersion: CODEMOD_SCHEMA_VERSION,
        skipped: occurrences.length,
        transformed: 0,
      };
    }
    if (input.mode === "dry-run") {
      return await runDryPreview(binary, input, rulePath, occurrences);
    }
    const fixableFiles = [
      ...new Set(
        occurrences.filter((item) => item.fixable).map((item) => item.file)
      ),
    ].toSorted();
    if (fixableFiles.length === 0) {
      return {
        changed: [],
        matched: occurrences.length,
        mode: "apply",
        occurrences,
        outcome: "clean",
        remaining: occurrences.length,
        ruleFile: input.ruleFile,
        schemaVersion: CODEMOD_SCHEMA_VERSION,
        skipped: occurrences.length,
        transformed: 0,
      };
    }
    const safetyChecks = await Promise.all(
      fixableFiles.map(async (file) => ({
        file,
        safe: await isRegularWritable(input.root, file),
      }))
    );
    const unsafe = safetyChecks.find((item) => !item.safe);
    if (unsafe !== undefined) {
      return incompleteReport(
        input,
        `cannot rewrite "${unsafe.file}": expected a regular file inside the repository without links`
      );
    }
    const originals = new Map<string, string>(
      await Promise.all(
        fixableFiles.map(async (file): Promise<readonly [string, string]> => [
          file,
          await Bun.file(path.join(input.root, file)).text(),
        ])
      )
    );
    const updated = await exec(
      [
        binary,
        "scan",
        "--rule",
        rulePath,
        "--update-all",
        "--",
        ...fixableFiles,
      ],
      input.root
    );
    const afterTexts = await Promise.all(
      fixableFiles.map(async (file) => ({
        after: await Bun.file(path.join(input.root, file)).text(),
        file,
      }))
    );
    const changed: string[] = [];
    const diffs: string[] = [];
    for (const { after, file } of afterTexts) {
      const before = originals.get(file) ?? "";
      if (before !== after) {
        changed.push(file);
        diffs.push(diffPair(file, before, after));
      }
    }
    if (updated.exitCode > 1) {
      return {
        ...incompleteReport(
          input,
          updated.stderr.trim() || `codemod apply exited ${updated.exitCode}`
        ),
        changed,
        ...(diffs.length === 0 ? {} : { diff: diffs.join("\n") }),
      };
    }
    const afterScan = await scanRule(binary, input.root, rulePath, input.paths);
    if (!afterScan.ok) {
      return incompleteReport(input, afterScan.reason);
    }
    const remaining = afterScan.occurrences.length;
    const transformed = Math.max(0, occurrences.length - remaining);
    return {
      changed,
      ...(diffs.length === 0 ? {} : { diff: diffs.join("\n") }),
      matched: occurrences.length,
      mode: "apply",
      occurrences: afterScan.occurrences,
      outcome: "clean",
      remaining,
      ruleFile: input.ruleFile,
      schemaVersion: CODEMOD_SCHEMA_VERSION,
      skipped: remaining,
      transformed,
    };
  };
