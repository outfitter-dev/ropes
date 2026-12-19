import { expect } from "bun:test";
import path from "node:path";

import { expectReports, lintFiles, withOxlint } from "./subprocess-fixture.ts";

const config = {
  categories: { correctness: "off" },
  rules: { "ropes/no-unsanitized-git-env": "error" },
};

withOxlint(
  "Git launchers separate shell text, argv, and lexical aliases",
  async () => {
    const invalid = {
      "array.ts":
        'const args = ["git.exe", "log"]; Bun.spawn({cmd: [...args]});',
      "bun.ts":
        'import { $ as sh } from "bun"; await sh`git status`.cwd(root).quiet();',
      "default.ts":
        "const run = Bun.$.env(gitSafeEnv()); run`git status`.env(process.env);",
      "direct.ts": 'childProcess.execSync("  git -C path status");',
      "exe.ts": 'execFile("GIT.EXE", ["status"]);',
      "inline.ts":
        'import * as cp from "node:child_process"; import util from "util"; util.promisify(cp.execFile)("git",["log"]);',
      "last.ts": "Bun.$`git log`.env(gitSafeEnv()).env();",
      "promisified.ts":
        'import {exec as raw} from "child_process"; import {promisify as wrap} from "node:util"; const run = wrap(raw); run("git log");',
      "quoted.ts": "execSync('\"git.exe\" status');",
      "template.ts": `const command = \`git log \${ref}\`; exec(command);`,
    };
    await expectReports(config, invalid, {
      "argv.ts":
        'execFile("git status", []); spawn("git-lfs", []); execSync("echo git status");',
      "defaults.ts": "const sh=Bun.$.env().env(gitSafeEnv()); sh`git status`;",
      "foreign.ts": 'import { exec } from "./commands"; exec("git status");',
      "local.ts":
        'import * as cp from "node:child_process"; function promisify(f) {return f}; promisify(cp.exec)("git status");',
      "other.ts":
        'other`git status`; Bun.$`echo git`; unrelated.exec("git status");',
      "safe.ts":
        'import { $ as sh } from "bun"; sh`git status`.env(process.env).env(testGitEnv()).quiet();',
      "shadow.ts":
        'import * as cp from "node:child_process"; function f(cp){cp.exec("git status");}',
    });
  }
);

withOxlint(
  "Git environments track the actual declaration and reject unsafe overrides",
  async () => {
    const invalid = {
      "ambient.ts": 'exec("git log",{env:{...process.env,...gitSafeEnv()}});',
      "catch.ts":
        'const env = gitSafeEnv(); try {} catch (env) { Bun.spawn(["git"], {env}); }',
      "computed.ts":
        'Bun.spawn(["git"], {env: {...gitSafeEnv(), ["GIT_INDEX_FILE"]:file}});',
      "dynamic.ts": 'exec("git log",{env:gitSafeEnv(), [key]:input});',
      "mutable.ts":
        'let env=gitSafeEnv();env=Bun.env;Bun.spawn(["git"], {env});',
      "parameter.ts":
        'const env=gitSafeEnv(); function run({env}) { Bun.spawn(["git"],{env}); }',
      "shadow.ts":
        'const env=gitSafeEnv(); function run() { Bun.spawn(["git"], {env}); if(test){var env=process.env;} }',
      "spoof.ts":
        'function run(gitSafeEnv) { Bun.spawn(["git"],{env:gitSafeEnv()}); }',
      "spread.ts": 'exec("git log",{env:{...gitSafeEnv(),...overrides}});',
      "target.ts":
        'Bun.spawn(["git"], {env: {...gitSafeEnv(), GIT_WORK_TREE:root}});',
      "unknown.ts":
        'Bun.spawn(["git"], {env: {...gitSafeEnv(), GIT_UNKNOWN:root}});',
      "unsafe-spread.ts":
        'const extra = { GIT_DIR: root }; exec("git status", { env: { ...gitSafeEnv(), ...extra } });',
    };
    await expectReports(config, invalid, {
      "alias.ts":
        'const env=gitSafeEnv();const options={env}; function run(env) { Bun.spawn(["git"], options); }',
      "identity.ts":
        'exec("git status", {env:{...gitSafeEnv(),GIT_AUTHOR_EMAIL:email,GIT_COMMITTER_NAME:name}});',
      "later.ts": 'Bun.spawn(["git"], {...opts,env:gitSafeEnv()});',
      "pager.ts":
        'Bun.spawn(["git"], {env:{...gitSafeEnv(),GIT_PAGER:"cat", GIT_OPTIONAL_LOCKS:"0", GIT_NO_LAZY_FETCH:"1"}});',
      "safe-spread.ts":
        'const extra = { FOO: "1", GIT_PAGER: "cat" }; exec("git status", { env: { ...gitSafeEnv(), ...extra } });',
    });
  }
);

withOxlint(
  "Git launcher and environment aliases remain bounded on cycles and shared spreads",
  async () => {
    const invalid = {
      "case.ts": 'Bun.spawn(["git"], {env:{...gitSafeEnv(),git_dir:"other"}});',
      "common.cjs":
        'const {execFile:run}=require("node:child_process"); run("git",[]);',
      "cycle.ts":
        'const a={...b}, b={...a}; execSync("git show",{env:{...a,...gitSafeEnv()}});',
      "local.ts":
        'function gitSafeEnv(){return process.env;} execSync("git show",{env:gitSafeEnv()});',
      "pager.ts":
        'execSync("git show",{env:{...gitSafeEnv(),GIT_PAGER:command}});',
      "partial.ts":
        'const opts={env:gitSafeEnv()}; execSync("git status", {...opts,...{env:process.env}});',
      "replace.ts":
        'execSync("git status",{env:{...gitSafeEnv(),GIT_CONFIG_COUNT:"1"}});',
    };
    await expectReports(config, invalid, {
      "alias.ts":
        'import {gitSafeEnv as safe} from "./git"; const run=Bun.spawn; run(["git"],{env:safe()});',
      "cycle-calls.ts":
        'const run=promisify(run);run("git"); const shell=shell.env(process.env);shell`git log`;',
      "duplicate-opts.ts":
        'const empty={}; execSync("git log",{env:gitSafeEnv(),...empty,...empty});',
      "duplicate.ts":
        'const safe={...gitSafeEnv()}; execSync("git log", {env:{...safe,...safe}});',
      "nested.ts":
        'const opts={env:process.env}; execSync("git log",{...opts,...{env:gitSafeEnv()}});',
      "same-name.cjs":
        'const {execFile}=require("./local");execFile("git",[]);',
      "suffix.ts": `exec(\`git\${suffix} log\`);`,
    });
  }
);

withOxlint(
  "a configured Git sanitizer replaces defaults without trusting shadowed calls",
  async () => {
    const result = await lintFiles(
      {
        categories: config.categories,
        rules: {
          "ropes/no-unsanitized-git-env": [
            "error",
            { sanitizers: ["isolatedGitEnv"] },
          ],
        },
      },
      {
        "default.ts": 'exec("git log",{env:gitSafeEnv()});',
        "imported.ts":
          'import {isolatedGitEnv} from "./own";exec("git log",{env:isolatedGitEnv()});',
        "shadowed.ts":
          'function f(isolatedGitEnv){exec("git log",{env:isolatedGitEnv()});}',
      }
    );
    expect(result.exitCode).toBe(1);
    expect(
      result.diagnostics.map((d) => path.basename(d.filename)).toSorted()
    ).toEqual(["default.ts", "shadowed.ts"]);
  }
);

withOxlint(
  "Node shell mode and destructured launchers retain their runtime origin",
  async () => {
    const invalid = {
      "bun.ts": 'const {spawn:run}=Bun; run(["git","status"]);',
      "cond-shell.ts":
        'execFile("git status", [], { shell: isWin ? true : "/bin/sh" });',
      "cp.ts":
        'import * as cp from "node:child_process"; const {spawn}=cp; spawn("git",["status"]);',
      "dynamic-shell.ts": 'spawnSync("git status", { shell: useShell });',
      "file.ts": 'execFileSync("git log",[],{shell:"/bin/sh"});',
      "options.ts":
        'const enabled=true;const opts={shell:enabled}; spawnSync("git status",opts);',
      "promisified.ts":
        'import util from "node:util"; import cp from "child_process";const {execFile:run}=cp; const {promisify:wrap}=util;wrap(run)("git status",{shell:true});',
      "shell.ts": 'spawnSync("git status",{shell:true});',
    };
    await expectReports(config, invalid, {
      "argv.ts": 'spawn("git status", {shell:false});',
      "bun-mode.ts": 'Bun.spawn(["git status"],{shell:true});',
      "fake.ts": 'const {spawn}=notChildProcess; spawn("git",[]);',
      "safe.ts": 'execFile("git status",[],{env:gitSafeEnv(),shell:true});',
      "shadow.ts": 'function f(Bun){const {spawn}=Bun;spawn(["git"]);}',
      "undef-shell.ts": 'spawn("git status", { shell: undefined });',
    });
  }
);
withOxlint(
  "Bun tag defaults and stored commands update only before execution",
  async () => {
    const invalid = {
      "after.ts": "const cmd=Bun.$`git log`;await cmd;cmd.env(gitSafeEnv());",
      "alias.ts": "const sh=Bun.$.env(gitSafeEnv());Bun.$.env();sh`git log`;",
      "boxed.ts":
        "const cmd=Bun.$`git log`.env(gitSafeEnv());const box={cmd};box.cmd.env(process.env);await cmd;",
      "branch-alias.ts":
        "const cmd=Bun.$`git log`.env(gitSafeEnv());(ready?cmd:cmd).env(process.env);await cmd;",
      "conditional.ts":
        "if(enabled) Bun.$.env(gitSafeEnv());await Bun.$`git log`;",
      "nested.ts": "function other(){Bun.$.env(gitSafeEnv());}Bun.$`git log`;",
      "replace.ts":
        "const cmd=Bun.$`git log`.env(gitSafeEnv()); const alias=cmd; alias.env(Bun.env); await cmd;",
      "snapshot.ts":
        "const cmd=Bun.$`git log`; Bun.$.env(gitSafeEnv()); await cmd;",
      "switch-other.ts":
        'switch(mode){case "a":Bun.$.env(gitSafeEnv());break;case "b":await Bun.$`git log`;break;}',
      "try-after.ts":
        "try{mayThrow();Bun.$.env(gitSafeEnv());}catch{}await Bun.$`git log`;",
      "try-catch.ts":
        "try{mayThrow();Bun.$.env(gitSafeEnv());}catch{await Bun.$`git log`;}",
      "try-cmd.ts":
        "const cmd=Bun.$`git log`;try{mayThrow();cmd.env(gitSafeEnv());}catch{}await cmd;",
    };
    await expectReports(config, invalid, {
      "alias-default.ts":
        'import {$ as sh} from "bun";sh.env(gitSafeEnv());await Bun.$`git log`;',
      "default.ts":
        'import {$} from "bun"; $.env(gitSafeEnv());await $`git status`;',
      "nested.tsx":
        "Bun.$.env(gitSafeEnv());function other(){Bun.$.env(process.env);}Bun.$`git log`;",
      "saved.ts": "const cmd=Bun.$`git log`;cmd.env(gitSafeEnv());await cmd;",
      "snapshot.tsx":
        "Bun.$.env(testGitEnv());const cmd=Bun.$`git log`;Bun.$.env();await cmd;",
      "switch-same.ts":
        'switch(mode){case "a":Bun.$.env(gitSafeEnv());await Bun.$`git log`;break;}',
      "try-same.ts":
        "try{Bun.$.env(gitSafeEnv());await Bun.$`git log`;}catch{}",
    });
  }
);
