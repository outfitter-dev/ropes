import { stat } from "node:fs/promises";
import path from "node:path";

interface CodegenRule {
  readonly checkPaths: readonly string[];
  readonly defaultCommand: string;
  readonly label: string;
  readonly match: (entry: string) => boolean;
  readonly scriptNames: readonly string[];
}

const CODEGEN_RULES: readonly CodegenRule[] = [
  {
    checkPaths: [".next/types", ".next/dev/types"],
    defaultCommand: "bun x next typegen",
    label: "Next.js generated types (.next/types)",
    match: (entry) =>
      entry.includes(".next/types") || entry.includes(".next/dev/types"),
    scriptNames: ["typegen", "next:typegen"],
  },
  {
    checkPaths: [".svelte-kit"],
    defaultCommand: "bun x svelte-kit sync",
    label: "SvelteKit generated config (.svelte-kit)",
    match: (entry) => entry.includes(".svelte-kit/"),
    scriptNames: ["sync", "prepare"],
  },
  {
    checkPaths: [".nuxt"],
    defaultCommand: "bun x nuxt prepare",
    label: "Nuxt generated config (.nuxt)",
    match: (entry) => entry.includes(".nuxt/"),
    scriptNames: ["postinstall", "prepare"],
  },
  {
    checkPaths: [".astro/types.d.ts"],
    defaultCommand: "bun x astro sync",
    label: "Astro generated types (.astro/types.d.ts)",
    match: (entry) => entry.includes(".astro/types.d.ts"),
    scriptNames: ["sync"],
  },
  {
    checkPaths: [".react-router/types"],
    defaultCommand: "bun x react-router typegen",
    label: "React Router generated types (.react-router/types)",
    match: (entry) => entry.includes(".react-router/types"),
    scriptNames: ["typegen"],
  },
];

const readPackageScripts = async (
  root: string
): Promise<Readonly<Record<string, string>>> => {
  const pkgFile = Bun.file(path.join(root, "package.json"));
  if (!(await pkgFile.exists())) {
    return {};
  }
  try {
    const raw: unknown = JSON.parse(await pkgFile.text());
    if (
      typeof raw === "object" &&
      raw !== null &&
      "scripts" in raw &&
      typeof raw.scripts === "object" &&
      raw.scripts !== null
    ) {
      const scripts: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw.scripts)) {
        if (typeof value === "string") {
          scripts[key] = value;
        }
      }
      return scripts;
    }
  } catch {
    return {};
  }
  return {};
};

const readCompilerConfigEntries = async (
  root: string,
  configFile: string
): Promise<string[]> => {
  const config = Bun.file(path.join(root, configFile));
  if (!(await config.exists())) {
    return [];
  }
  try {
    const raw: unknown = Bun.JSONC.parse(await config.text());
    if (typeof raw !== "object" || raw === null) {
      return [];
    }
    const entries: string[] = [];
    if ("extends" in raw) {
      if (typeof raw.extends === "string") {
        entries.push(raw.extends);
      } else if (Array.isArray(raw.extends)) {
        for (const item of raw.extends) {
          if (typeof item === "string") {
            entries.push(item);
          }
        }
      }
    }
    if ("include" in raw && Array.isArray(raw.include)) {
      for (const item of raw.include) {
        if (typeof item === "string") {
          entries.push(item);
        }
      }
    }
    return entries;
  } catch {
    return [];
  }
};

const candidatePathsFor = (
  configDir: string,
  entry: string,
  rule: CodegenRule
): string[] => {
  const normalized = entry.replaceAll("\\", "/");
  const candidates = new Set<string>();
  for (const checkPath of rule.checkPaths) {
    const markerIndex = normalized.indexOf(checkPath);
    if (markerIndex !== -1) {
      const prefix = normalized.slice(0, markerIndex);
      for (const sibling of rule.checkPaths) {
        candidates.add(path.resolve(configDir, `${prefix}${sibling}`));
      }
    }
  }
  if (candidates.size === 0) {
    for (const checkPath of rule.checkPaths) {
      candidates.add(path.resolve(configDir, checkPath));
    }
  }
  return [...candidates];
};

/**
 * Checks whether the compiler config depends on framework-generated types that
 * are absent on disk. Never invokes codegen or writes files; returns an
 * actionable pre-step message so read-only `rope check` exits 2 (`incomplete`).
 */
export const missingCodegenReason = async (
  root: string,
  configFile: string
): Promise<string | null> => {
  const entries = await readCompilerConfigEntries(root, configFile);
  if (entries.length === 0) {
    return null;
  }
  const configDir = path.dirname(path.join(root, configFile));
  const matched = CODEGEN_RULES.flatMap((rule) => {
    const matchingEntries = entries.filter((entry) => rule.match(entry));
    return matchingEntries.length === 0 ? [] : [{ matchingEntries, rule }];
  });
  if (matched.length === 0) {
    return null;
  }
  const checks = await Promise.all(
    matched.map(async ({ matchingEntries, rule }) => {
      const candidateSet = new Set<string>();
      for (const entry of matchingEntries) {
        for (const candidate of candidatePathsFor(configDir, entry, rule)) {
          candidateSet.add(candidate);
        }
      }
      const present = await Promise.all(
        [...candidateSet].map(
          async (candidate) =>
            (await stat(candidate).catch(() => null)) !== null
        )
      );
      return {
        exists: present.some(Boolean),
        rule,
      };
    })
  );
  const missing = checks.find((entry) => !entry.exists);
  if (missing === undefined) {
    return null;
  }
  const scripts = await readPackageScripts(root);
  const scriptName = missing.rule.scriptNames.find((name) =>
    Object.hasOwn(scripts, name)
  );
  const preStep =
    scriptName === undefined
      ? missing.rule.defaultCommand
      : `bun run ${scriptName}`;
  return `Missing ${missing.rule.label} referenced by ${configFile}. Run \`${preStep}\` first before \`rope check\`.`;
};
