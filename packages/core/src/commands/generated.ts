import { gitOwns } from "./files.ts";
import { gitSafeEnv } from "./git-env.ts";

const ATTRIBUTE = "linguist-generated";

/**
 * The files git marks as generated, by the `linguist-generated` attribute
 * in any `.gitattributes` that applies. A path marked `-linguist-generated`
 * or `linguist-generated=false` is not one. Git is asked once for all the
 * files, and when it cannot answer, none counts as generated. Git only
 * answers for its own repository: in a workspace nested inside some other
 * checkout, that checkout's attributes say nothing about these files.
 */
export const generatedAmong = async (
  root: { readonly root: string; readonly vcsRoot: string },
  files: readonly string[]
): Promise<ReadonlySet<string>> => {
  if (files.length === 0 || !(await gitOwns(root.root, root.vcsRoot))) {
    return new Set();
  }
  try {
    const child = Bun.spawn(
      ["git", "-C", root.root, "check-attr", "-z", "--stdin", ATTRIBUTE],
      { env: gitSafeEnv(), stderr: "ignore", stdin: "pipe", stdout: "pipe" }
    );
    await child.stdin.write(files.map((file) => `${file}\0`).join(""));
    await child.stdin.end();
    const [stdout, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    if (exitCode !== 0) {
      return new Set();
    }
    // One record a file: its path, the attribute, then the value.
    const fields = stdout.split("\0");
    const marked = new Set<string>();
    for (let at = 0; at + 2 < fields.length; at += 3) {
      const [file, , value] = fields.slice(at, at + 3);
      if (file !== undefined && (value === "set" || value === "true")) {
        marked.add(file);
      }
    }
    return marked;
  } catch {
    return new Set();
  }
};
