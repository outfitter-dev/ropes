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
  /** The tool's own config, and the setting in it that turns the purpose off. */
  readonly unless: { readonly path: string; readonly setting: RegExp };
}

type Env = Readonly<Record<string, string | undefined>>;

const isFile = async (file: string): Promise<boolean> => {
  const found = await stat(file).catch(() => null);
  return found?.isFile() === true;
};

const named = (needs: NeedsEngine): string =>
  needs.commands.map((command) => `\`${command}\``).join(" or ");

/** The variable's value serves when it is the executable, or a folder that holds one. */
const overridden = async (
  needs: NeedsEngine,
  value: string
): Promise<boolean> => {
  if (await isFile(value)) {
    return true;
  }
  const inside = await Promise.all(
    needs.commands.map((command) => isFile(path.join(value, command)))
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
    return (await overridden(needs, value))
      ? null
      : `This preset turns on ${needs.purpose}, and \`${needs.override}\` names \`${value}\`, where there is no ${named(needs)} to run them. Point it at one, or unset it.`;
  }
  return needs.commands.some((command) => whichLocal(command, root) !== null)
    ? null
    : `This preset turns on ${needs.purpose}, which need ${named(needs)} to run, and neither is installed here or on \`PATH\`. Add ${needs.install} as a dev dependency.`;
};

const COMMENTS = /\/\*[\s\S]*?\*\/|\/\/.*$/gmu;

/**
 * Whether the tool's own config turns the purpose off. The file is read as
 * text and never run, so a setting worked out in code is not seen, and the
 * engine is still asked for.
 */
export const turnedOff = async (
  needs: NeedsEngine,
  root: string
): Promise<boolean> => {
  const file = Bun.file(path.join(root, needs.unless.path));
  if (!(await file.exists())) {
    return false;
  }
  const text = await file.text().catch(() => "");
  return needs.unless.setting.test(text.replaceAll(COMMENTS, ""));
};
