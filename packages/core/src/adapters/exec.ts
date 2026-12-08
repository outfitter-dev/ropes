import { enginePath } from "./stand-in.ts";

export interface Exit {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a command to completion and collects what it printed. */
export const exec = async (
  command: readonly string[],
  cwd?: string,
  env?: Readonly<Record<string, string>>,
  signal?: AbortSignal
): Promise<Exit> => {
  const searchPath = await enginePath();
  const childEnv: Record<string, string | undefined> = {
    ...Bun.env,
    NO_COLOR: "1",
    ...env,
    ...(searchPath === undefined ? {} : { PATH: searchPath }),
  };
  if (env?.FORCE_COLOR === undefined) {
    delete childEnv.FORCE_COLOR;
  }
  if (env?.CLICOLOR_FORCE === undefined) {
    delete childEnv.CLICOLOR_FORCE;
  }
  const child = Bun.spawn([...command], {
    ...(cwd === undefined ? {} : { cwd }),
    env: childEnv,
    ...(signal === undefined ? {} : { signal }),
    stderr: "pipe",
    stdin: "ignore",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stderr, stdout };
};
