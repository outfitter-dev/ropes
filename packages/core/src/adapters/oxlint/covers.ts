import path from "node:path";

import type { Covered } from "../adapter.ts";
import { exec } from "../exec.ts";
import { locate } from "./run.ts";

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

/**
 * The files the linter would lint from the root, as it lists them itself
 * with `--debug=files`: one path a line, after its own config, its ignore
 * patterns and the ignore files it honours. It lints nothing. A linter too
 * old to know the flag exits with an error, and the list is then unread.
 * A line is a path as it stands: only its line ending is dropped, so a name
 * that starts or ends with a space is still the file the caller named.
 */
export const covers = async (
  command: string,
  root: string,
  paths: readonly string[]
): Promise<Covered> => {
  const binary = locate(command, root);
  if (binary === null) {
    return {
      ok: false,
      reason: `${command} is not installed in the repository or on PATH`,
    };
  }
  const { exitCode, stderr, stdout } = await exec(
    [binary, "--debug=files", ...(paths.length === 0 ? [] : ["--", ...paths])],
    root
  );
  if (exitCode !== 0) {
    const detail = firstLine(stderr) || firstLine(stdout) || "no message";
    return {
      ok: false,
      reason: `${command} --debug=files exited ${exitCode}: ${detail}`,
    };
  }
  const files = stdout
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
    .filter((line) => line !== "")
    .map((line) =>
      path.posix.normalize(
        path.sep === "/" ? line : line.replaceAll(path.sep, "/")
      )
    );
  return { files: [...new Set(files)].toSorted(), ok: true };
};
