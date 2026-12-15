import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { bunCheckAdapter } from "../src/adapters/bun-check/adapter.ts";
import { compilerCoverage } from "../src/adapters/bun-check/migrate/typescript-compiler/coverage.ts";
import { createCommands } from "../src/commands/registry.ts";
import { CompareReportSchema } from "../src/contracts/compare.ts";
import { fakeCommand } from "./fake-command.ts";

const withCompilers = (label: string, body: () => Promise<void>) => {
  if (Bun.which("tsc") === null || Bun.which("bun") === null) {
    test.skip(`${label} (requires tsc and Bun on PATH)`, body);
  } else {
    test(label, body, 30_000);
  }
};

let root = "";
const write = (file: string, contents: string) =>
  Bun.write(path.join(root, file), contents);
const config = `pilot = 0
[typescript]
enabled = true
preset = false
`;
const nativeConfig = {
  compilerOptions: {
    module: "ESNext",
    moduleResolution: "Bundler",
    noEmit: true,
    strict: true,
    types: [],
  },
  include: ["src/**/*.ts", "gen/**/*.d.ts"],
};
const adapter = bunCheckAdapter({ configFile: "tsconfig.json" });
const commands = createCommands({ adapters: () => [adapter] });
const comparison = async (required = true, paths: readonly string[] = []) => {
  const result = await commands.compare?.({
    cwd: root,
    json: true,
    paths,
    ...(required ? { requireAdapters: ["bun-check"] } : {}),
  });
  return {
    code: result?.exitCode,
    report: CompareReportSchema.parse(JSON.parse(result?.output ?? "")),
  };
};

beforeEach(async () => {
  root = await realpath(
    await mkdtemp(path.join(tmpdir(), "ropes-type-inputs-"))
  );
  await mkdir(path.join(root, ".git"));
  await Promise.all([
    write("ropes.toml", config),
    write("tsconfig.json", JSON.stringify(nativeConfig)),
    write(
      "src/a.ts",
      'import { x } from "../imported"; export const y: number=x;\n'
    ),
    write("imported.ts", "export const x = 1;\n"),
    write("gen/api.d.ts", "export declare const value: string;\n"),
    write("package.json", JSON.stringify({ scripts: { check: "exit 73" } })),
  ]);
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});

withCompilers(
  "a required type comparison includes imported files and generated declarations",
  async () => {
    await write(
      "ropes.toml",
      'pilot = 0\nexclude = ["imported.ts","gen/**"]\n[typescript]\nenabled = true\npreset = false\n'
    );
    const gap = await comparison();
    expect(gap.report.compared[0]?.toolOnly.map((f) => f.path)).toEqual([
      "gen/api.d.ts",
      "imported.ts",
    ]);
    expect(gap.report.adoption?.[0]?.status).toBe("gap");
    expect(gap.code).toBe(1);
    await write("ropes.toml", config);
    const covered = await comparison();
    expect(covered.report.compared[0]?.both).toBe(3);
    expect(covered.report.adoption?.[0]?.status).toBe("covered");
    expect(covered.code).toBe(0);
  }
);

withCompilers(
  "project evidence never narrows explicit checks or qualifies a partial selection",
  async () => {
    await write("standalone.ts", 'export const x: number = "wrong";');
    const run = await commands.check?.({
      cwd: root,
      json: true,
      paths: ["standalone.ts"],
    });
    expect(run?.exitCode).toBe(1);
    expect(run?.output).toContain("TS2322");
    const partial = await comparison(true, ["src/a.ts"]);
    expect(partial.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(partial.code).toBe(2);
    const normal = await comparison(false);
    expect(
      normal.report.notCompared.some((entry) => entry.adapter === "bun-check")
    ).toBe(true);
  }
);

withCompilers(
  "multiple projects and compiler configurations cannot qualify a root-only list",
  async () => {
    await write(
      "tsconfig.json",
      JSON.stringify({ ...nativeConfig, references: [{ path: "./nested" }] })
    );
    const refs = await comparison();
    expect(refs.report.adoption?.[0]?.status).toBe("unconfirmed");
    await write("tsconfig.json", JSON.stringify(nativeConfig));
    await write("nested/tsconfig.json", "{}");
    const nested = await comparison();
    expect(nested.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(nested.report.compared[0]?.reason).toContain("nested/tsconfig.json");
  }
);

withCompilers(
  "an empty, missing, disabled or writable project cannot qualify",
  async () => {
    await write(
      "ropes.toml",
      config.replace("enabled = true", "enabled = false")
    );
    const disabled = await comparison();
    expect(disabled.report.adoption?.[0]?.status).toBe("unconfirmed");
    await write("ropes.toml", config);
    await write("tsconfig.json", JSON.stringify({ include: [] }));
    const empty = await comparison();
    expect(empty.code).toBe(2);
    await write(
      "tsconfig.json",
      JSON.stringify({
        ...nativeConfig,
        compilerOptions: {
          ...nativeConfig.compilerOptions,
          incremental: true,
          tsBuildInfoFile: "state.tsbuildinfo",
        },
      })
    );
    const writeRisk = await comparison();
    expect(writeRisk.report.compared[0]?.reason).toContain("tsBuildInfoFile");
    expect(await Bun.file(path.join(root, "state.tsbuildinfo")).exists()).toBe(
      false
    );
    await rm(path.join(root, "tsconfig.json"));
    const missing = await comparison();
    expect(missing.report.adoption?.[0]?.status).toBe("unconfirmed");
    expect(missing.code).toBe(2);
  }
);

withCompilers(
  "lists must agree, stay local and be free of diagnostics",
  async () => {
    const local = path.join(root, "src/a.ts");
    const command = await fakeCommand(
      path.join(root, "list-bun"),
      `
    const {stdout,stderr,code}=await Bun.file("answer.json").json();
    process.stdout.write(stdout);
    process.stderr.write(stderr);
    process.exitCode=code;
  `
    );
    const list = compilerCoverage(command, "tsconfig.json");
    const probe = async (stdout: string, stderr = "", code = 0) => {
      await write("answer.json", JSON.stringify({ code, stderr, stdout }));
      const result = await list(root, ["tsconfig.json"]);
      return result.ok ? result.files : result.reason;
    };
    const valid = [
      local,
      local,
      path.join(root, "gen/api.d.ts"),
      path.join(root, "imported.ts"),
      "bundled:///libs/lib.es5.d.ts",
      "",
    ].join("\r\n");
    expect(await probe(valid)).toEqual([
      "gen/api.d.ts",
      "imported.ts",
      "src/a.ts",
    ]);
    expect(await probe(local)).toContain("different");
    expect(await probe("bundled:///libs/lib.es5.d.ts")).toContain("no local");
    expect(await probe(`${valid}error TS1000: bad input`)).toContain(
      "unusable"
    );
    expect(await probe(valid, "unknown warning")).toContain("cleanly");
    expect(await probe(valid, "", 1)).toContain("cleanly");
    expect(await probe(path.join(root, "absent.ts"))).toContain("missing");
    expect(await probe(`${root}/../other.ts`)).toContain("unusable");
    expect(await probe(process.execPath)).toContain("outside");
  }
);

withCompilers(
  "a link out of the workspace cannot be hidden in project coverage",
  async () => {
    const other = await realpath(
      await mkdtemp(path.join(tmpdir(), "ropes-outside-"))
    );
    try {
      await Bun.write(path.join(other, "foreign.ts"), "export const x = 1;\n");
      await symlink(other, path.join(root, "linked"), "junction");
      await write(
        "src/a.ts",
        'import { x } from "../linked/foreign"; export const y=x;\n'
      );
      const linked = await comparison();
      expect(linked.code).toBe(2);
      expect(linked.report.compared[0]?.reason).toContain("outside");
    } finally {
      await rm(other, { force: true, recursive: true });
    }
  }
);
