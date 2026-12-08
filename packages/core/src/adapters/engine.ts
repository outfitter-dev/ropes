import { stat } from "node:fs/promises";
import path from "node:path";

import { whichLocal } from "./local.ts";

/** A separate executable a tool starts to run something a preset turns on. */
export interface NeedsEngine {
  /** The names the tool looks for, the preferred one first. */
  readonly commands: readonly string[];
  /** The variable that names the executable, or its folder, ahead of any search. */
  readonly override: string;
  /** What the preset turns on that needs one, as the object of "turns on". */
  readonly purpose: string;
  /** The package and version to add when none is there. */
  readonly install: string;
  /**
   * The tool's own config, and the setting that turns the purpose off when
   * the table it sits in gives it `false`.
   */
  readonly unless: {
    readonly generatedOff?: boolean;
    readonly generatedPath?: string;
    readonly path: string;
    readonly table: string;
    readonly setting: string;
  };
}

type Env = Readonly<Record<string, string | undefined>>;

const isFile = async (file: string): Promise<boolean> => {
  const found = await stat(file).catch(() => null);
  return found?.isFile() === true;
};

/** The file names a command goes by: a package manager's shims on Windows. */
export const fileNames = (
  command: string,
  platform: string = process.platform
): readonly string[] =>
  platform === "win32" ? [`${command}.CMD`, `${command}.exe`] : [command];

const named = (needs: NeedsEngine): string =>
  needs.commands.map((command) => `\`${command}\``).join(" or ");

/**
 * The variable's value serves when it is the executable, or a folder that
 * holds one. The tool runs at the root, so a relative value starts there.
 */
const overridden = async (
  needs: NeedsEngine,
  root: string,
  given: string
): Promise<boolean> => {
  // An empty value names nothing, and must not come to mean the root.
  if (given === "") {
    return false;
  }
  const value = path.resolve(root, given);
  if (await isFile(value)) {
    return true;
  }
  const inside = await Promise.all(
    needs.commands
      .flatMap((command) => fileNames(command))
      .map((file) => isFile(path.join(value, file)))
  );
  return inside.includes(true);
};

/**
 * What is wrong when a preset needs an engine, or null when the tool would
 * find one. The search is the tool's own: the variable first, and it alone
 * when it is set, then a package's command at or above the root, then
 * `PATH`. A package folder with no command linked does not serve, and a
 * command no package installed does.
 */
export const engineProblem = async (
  needs: NeedsEngine,
  root: string,
  env: Env = Bun.env
): Promise<string | null> => {
  const value = env[needs.override];
  if (value !== undefined) {
    return (await overridden(needs, root, value))
      ? null
      : `This preset turns on ${needs.purpose}, and \`${needs.override}\` names \`${value}\`, where there is no ${named(needs)} to run them. Point it at one, or unset it.`;
  }
  return needs.commands.some((command) => whichLocal(command, root) !== null)
    ? null
    : `This preset turns on ${needs.purpose}, which need ${named(needs)} to run, and neither is installed here or on \`PATH\`. Add ${needs.install} as a dev dependency.`;
};

/**
 * A string, or a comment. A string is matched first and kept, so a glob
 * such as "dist/**" inside one neither opens nor closes a comment.
 */
const STRING_OR_COMMENT =
  /(?<kept>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*$/gmu;

const withoutComments = (text: string): string =>
  text.replaceAll(STRING_OR_COMMENT, (_all, kept?: string) => kept ?? "");

/**
 * Whether the tool's own config turns the purpose off. The file is read as
 * text and never run, so only the plain case counts: the setting is named
 * once in the file, in the table, as `false`, and nothing is spread into
 * that table that could turn it back on. Anything else is taken as on, and
 * the engine is still asked for.
 */
export const turnedOff = async (
  needs: NeedsEngine,
  root: string
): Promise<boolean> => {
  const {
    generatedOff,
    generatedPath,
    path: config,
    setting,
    table,
  } = needs.unless;
  const file = Bun.file(path.join(root, config));
  if (!(await file.exists())) {
    return false;
  }
  const raw = await file.text().catch(() => "");
  const text = withoutComments(raw);
  const mentions = text.split(setting).length - 1;
  if (mentions === 1) {
    const inside = new RegExp(
      `\\b${table}["']?\\s*:\\s*\\{([^{}]*)\\}`,
      "u"
    ).exec(text)?.[1];
    return (
      inside !== undefined &&
      !inside.includes("...") &&
      new RegExp(`\\b${setting}["']?\\s*:\\s*false\\b`, "u").test(inside)
    );
  }
  if (
    mentions === 0 &&
    generatedOff === true &&
    generatedPath !== undefined &&
    text.includes(generatedPath)
  ) {
    return true;
  }
  return false;
};
