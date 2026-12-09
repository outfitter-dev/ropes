import path from "node:path";

import { TOML, YAML } from "bun";

import type { Inspection, SourceFile } from "./types.ts";

export interface RuleScope {
  config: string;
  rules: string[];
  cases: { folder: string; snapshot: string }[];
  requiredDirs: string[];
}

export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const inside = (folder: string, file: string) =>
  folder === "." || file.startsWith(`${folder}/`);

export const under = (folders: string[], file: string) =>
  folders.some((folder) => inside(folder, file));

export const parseYaml = (file: SourceFile, result: Inspection): unknown => {
  try {
    return YAML.parse(file.content);
  } catch {
    result.errors.push({ message: "Cannot parse YAML.", path: file.path });
    return undefined;
  }
};

const resolveFolder = (config: string, value: unknown): string | undefined => {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.includes("\\")
  ) {
    return undefined;
  }
  const folder = path.posix
    .normalize(path.posix.join(path.posix.dirname(config), value))
    .replace(/\/$/u, "");
  return path.posix.isAbsolute(value) ||
    folder === ".." ||
    folder.startsWith("../")
    ? undefined
    : folder;
};

const folderList = (
  config: string,
  values: unknown,
  field: string,
  result: Inspection
): string[] => {
  if (!Array.isArray(values)) {
    result.errors.push({
      message: `${field} must be an array of repository-relative folders.`,
      path: config,
    });
    return [];
  }
  const folders: string[] = [];
  for (const value of values) {
    const folder = resolveFolder(config, value);
    if (folder === undefined) {
      result.errors.push({
        message: `${field} contains an invalid or escaping folder.`,
        path: config,
      });
    } else {
      folders.push(folder);
    }
  }
  return folders;
};

const caseDirectories = (
  config: string,
  values: unknown,
  result: Inspection
): RuleScope["cases"] => {
  if (values === undefined) {
    return [];
  }
  if (!Array.isArray(values)) {
    result.errors.push({
      message: "testConfigs must be an array.",
      path: config,
    });
    return [];
  }
  return values.flatMap((test) => {
    const directories = folderList(
      config,
      [record(test) ? test.testDir : undefined],
      "testConfigs.testDir",
      result
    );
    return directories.flatMap((folder) => {
      const snapshot = resolveFolder(
        path.posix.join(folder, "sgconfig.yml"),
        record(test) ? (test.snapshotDir ?? "__snapshots__") : undefined
      );
      if (snapshot === undefined) {
        result.errors.push({
          message:
            "testConfigs.snapshotDir contains an invalid or escaping folder.",
          path: config,
        });
        return [];
      }
      return [{ folder, snapshot }];
    });
  });
};

// Snapshot documents carry recorded diagnostics rather than authored examples.
export const inCases = (scope: RuleScope, file: string) =>
  scope.cases.some(
    ({ folder, snapshot }) => inside(folder, file) && !inside(snapshot, file)
  );

export const ruleScopes = (
  files: SourceFile[],
  result: Inspection
): RuleScope[] => {
  const scopes: RuleScope[] = [];
  for (const file of files) {
    const name = path.posix.basename(file.path);
    if (name === "sgconfig.yml" || name === "sgconfig.yaml") {
      const value = parseYaml(file, result);
      if (!record(value)) {
        result.errors.push({
          message: "ast-grep config must be an object.",
          path: file.path,
        });
        continue;
      }
      const rules = folderList(
        file.path,
        value.ruleDirs === undefined ? [] : value.ruleDirs,
        "ruleDirs",
        result
      );
      const cases = caseDirectories(file.path, value.testConfigs, result);
      scopes.push({
        cases,
        config: file.path,
        requiredDirs: [...rules, ...cases.map(({ folder }) => folder)],
        rules,
      });
    }
    if (name === "ropes.toml" || name === "rope.toml") {
      try {
        const config: unknown = TOML.parse(file.content);
        if (!record(config) || config.pilot !== 0) {
          result.errors.push({
            message:
              "Ropes config needs the supported pilot = 0 version marker.",
            path: file.path,
          });
          continue;
        }
        if (record(config.rules) && config.rules.local !== undefined) {
          const rules = folderList(
            file.path,
            config.rules.local,
            "rules.local",
            result
          );
          scopes.push({
            cases: [],
            config: file.path,
            requiredDirs: rules,
            rules,
          });
        }
      } catch {
        result.errors.push({
          message: "Cannot parse Ropes TOML config.",
          path: file.path,
        });
      }
    }
    if (
      name === "pack.toml" &&
      /(?:^|\/)rules\/[^/]+\/pack\.toml$/u.test(file.path)
    ) {
      const pack = path.posix.dirname(file.path);
      const rulesRoot = path.posix.dirname(pack);
      const parent = path.posix.dirname(rulesRoot);
      scopes.push({
        cases: [
          {
            folder: path.posix.join(
              parent,
              "tests/rules",
              path.posix.basename(pack)
            ),
            snapshot: path.posix.join(
              parent,
              "tests/rules",
              path.posix.basename(pack),
              "__snapshots__"
            ),
          },
        ],
        config: file.path,
        requiredDirs: [],
        rules: [pack],
      });
    }
  }
  return scopes;
};

/** Validate explicit paths against directory entries, including empty folders. */
export const validateRuleDirectories = (
  scopes: RuleScope[],
  directories: string[],
  result: Inspection
) => {
  const known = new Set(
    directories.map((directory) =>
      path.posix.normalize(directory || ".").replace(/\/$/u, "")
    )
  );
  for (const scope of scopes) {
    for (const folder of new Set(scope.requiredDirs)) {
      if (!known.has(folder)) {
        result.errors.push({
          message: `Configured directory ${folder} is missing or could not be inspected.`,
          path: scope.config,
        });
      }
    }
  }
};
