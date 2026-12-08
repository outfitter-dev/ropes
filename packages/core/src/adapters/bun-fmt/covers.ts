import type { Covered } from "../adapter.ts";
import { exec } from "../exec.ts";
import { bunConfigFlag } from "./bunfig.ts";
import { linesOf } from "./output.ts";

const lastLine = (text: string): string => text.trim().split("\n").at(-1) ?? "";

/**
 * The files the formatter would format from the root, as it lists them
 * itself with `--list-files`, after its config and the ignore files it
 * honours. It formats nothing. A named path is given as `./path`, since the
 * formatter reads a name that starts with `!` as files to leave out.
 */
export const covers = async (
  command: string,
  root: string,
  paths: readonly string[]
): Promise<Covered> => {
  const binary = Bun.which(command);
  if (binary === null) {
    return { ok: false, reason: `${command} is not on PATH` };
  }
  const configFlag = await bunConfigFlag(root);
  const { exitCode, stderr, stdout } = await exec(
    [
      binary,
      configFlag,
      "fmt",
      "--no-script",
      "--list-files",
      ...(paths.length === 0
        ? []
        : ["--", ...paths.map((file) => `./${file}`)]),
    ],
    root
  );
  if (exitCode !== 0) {
    const detail = lastLine(stderr) || "no message";
    return {
      ok: false,
      reason: `${command} fmt --list-files exited ${exitCode}: ${detail}`,
    };
  }
  return { files: [...new Set(linesOf(stdout))].toSorted(), ok: true };
};
