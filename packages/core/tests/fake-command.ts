import { chmod } from "node:fs/promises";
import path from "node:path";

const quotedForCmd = (value: string): string =>
  `"${value.replaceAll('"', '""')}"`;

/**
 * Writes a test-only JavaScript command and returns its absolute executable path.
 * The Windows shim names Bun absolutely because controlled tests may clear PATH.
 */
export const fakeCommand = async (
  file: string,
  javascript: string
): Promise<string> => {
  const command = path.resolve(file);
  if (process.platform === "win32") {
    const script = `${command}.js`;
    const shim = `${command}.cmd`;
    await Promise.all([
      Bun.write(script, javascript),
      Bun.write(
        shim,
        `@echo off\r\n${quotedForCmd(process.execPath)} ${quotedForCmd(script)} %*\r\n`
      ),
    ]);
    return shim;
  }
  await Bun.write(command, `#!${process.execPath}\n${javascript}`);
  await chmod(command, 0o755);
  return command;
};
