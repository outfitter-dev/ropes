import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkFiles } from "../../cli/scripts/packed-contents.ts";
import { run } from "../../cli/scripts/packed-run.ts";
import manifest from "../package.json" with { type: "json" };
import { smoke } from "./packed-smoke.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const digest = async (file: string) =>
  createHash("sha256")
    .update(await Bun.file(file).bytes())
    .digest("hex");

const releaseVersion = String.raw`(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}`;
const { tag } = manifest.publishConfig;
const suffix = tag === "canary" ? String.raw`-canary\.(?:0|[1-9][0-9]*)` : "";
assert.ok(tag === "canary" || tag === "latest");
assert.match(manifest.version, new RegExp(`^${releaseVersion}${suffix}$`, "u"));
assert.equal(manifest.publishConfig.access, "public");
const scratch = await realpath(
  await mkdtemp(path.join(tmpdir(), "rigging-packed-"))
);
try {
  const archives = ["rigging.tgz", "repeat.tgz"].map((file) =>
    path.join(scratch, file)
  );
  for (const archive of archives) {
    // eslint-disable-next-line no-await-in-loop -- compare two sequential packs of the same source
    await run(
      [
        process.execPath,
        "pm",
        "pack",
        "--ignore-scripts",
        "--filename",
        archive,
      ],
      path.join(ROOT, "packages/rigging")
    );
  }
  const [archive, repeated] = archives;
  assert.ok(archive !== undefined && repeated !== undefined);
  const sha256 = await digest(archive);
  assert.equal(await digest(repeated), sha256, "Packing must be reproducible");
  await checkFiles(
    archive,
    ["LICENSE", "README.md", "package.json", "src"],
    ["LICENSE", "README.md", "package.json", "src/cli.ts", "src/index.ts"]
  );
  console.log(
    await run(
      [
        process.execPath,
        path.join(ROOT, "node_modules/.bin/publint"),
        archive,
        "--strict",
      ],
      ROOT
    )
  );
  await smoke(scratch, archive);
  const output = process.env.RIGGING_PACKED_OUTPUT;
  if (output !== undefined) {
    const status = await run(["git", "status", "--porcelain"], ROOT);
    assert.equal(
      status.trim(),
      "",
      "Retained candidates require a clean committed source tree"
    );
    await mkdir(output);
    try {
      await copyFile(archive, path.join(output, "rigging.tgz"));
      const sourceCommit = await run(["git", "rev-parse", "HEAD"], ROOT);
      await Bun.write(
        path.join(output, "candidate.json"),
        `${JSON.stringify(
          {
            bun: Bun.version,
            name: manifest.name,
            sha256,
            sourceCommit: sourceCommit.trim(),
            tag: manifest.publishConfig.tag,
            version: manifest.version,
          },
          null,
          2
        )}\n`
      );
    } catch (error) {
      await rm(output, { force: true, recursive: true });
      throw error;
    }
  }
  console.log(
    `Packed ${manifest.name}@${manifest.version} passed. SHA-256 ${sha256}`
  );
} finally {
  await rm(scratch, { force: true, recursive: true });
}
