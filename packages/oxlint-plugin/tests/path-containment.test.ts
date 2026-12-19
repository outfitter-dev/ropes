import { expect } from "bun:test";
import path from "node:path";

import { expectReports, lintFiles, withOxlint } from "./subprocess-fixture.ts";

const config = {
  categories: { correctness: "off" },
  rules: {
    "ropes/no-inline-path-containment": [
      "error",
      { allowFiles: ["owned/path.ts"] },
    ],
  },
};

withOxlint(
  "path checks follow relative values, exact parent segments and resolved paths",
  async () => {
    await expectReports(
      config,
      {
        "aliases.ts":
          'import {relative as offset, sep as slash} from "node:path";const p=".."+slash;offset(a,b).includes(p);',
        "common.cjs":
          'const {realpathSync:canonical}=require("node:fs"); canonical(x).startsWith(root+path.sep);',
        "comparison.ts":
          'const rel=relative(a,b); if (rel===".." || ".."===rel || rel==="..") fail();',
        "first.ts":
          'const rel=path.relative(a,b).replaceAll(path.sep,"/"); const first=rel.split("/")[0]; first==="..";',
        "imported.ts":
          'import p from "node:path/win32";const diff=p.relative;const abs=p.isAbsolute;abs(diff(root,target));',
        "includes.ts":
          'const value=normalize(1,relative(root,file),options);value.includes("../");',
        "nested.ts":
          'import fs from "node:fs";const resolved=await fs.promises.realpath(file); resolved.startsWith(root+"/");',
        "own-other.ts": 'relative(a,b).startsWith("../");',
        "promise.ts":
          'import {realpath as canonical} from "node:fs/promises"; (await canonical(file)).startsWith(root + sep);',
        "reverse.ts":
          'if (".."!==relative(root,path).split(sep)[0]) return true;',
        "segment.ts":
          'import * as p from "path";const rootPrefix=base+p.sep; p.resolve(file).startsWith(rootPrefix);',
      },
      {
        "comment.ts":
          'const source="relative(a,b).startsWith(..)"; // isAbsolute(relative(a,b))',
        "foreign.ts":
          'import {relative,resolve} from "./labels"; relative(a,b).startsWith("../");resolve(name).startsWith(root+"/");',
        "local.ts":
          'function relative(a,b){return label;} relative(a,b).includes("..");',
        "logical.ts":
          'function contains(file,parent){return file.startsWith(parent + "/");} isAbsolute(relativeName);',
        "method.ts":
          'other.relative(a,b).startsWith("../"); objects.resolve(f).startsWith(root+sep);',
        "owned/path.ts": 'relative(a,b).startsWith("../");',
        "parentish.ts":
          'const x=relative(a,b); x.includes("..cache");x.startsWith("..data");',
        "receiver.ts":
          'import * as path from "node:path"; function label(path){return path.relative(a,b).startsWith("../");}',
        "second.ts":
          'const x=relative(a,b); x.split(sep)[1]===".."; x.split("|")[0]==="..";',
        "separator.ts":
          'function check(sep){return relative(a,b).includes(".."+sep);}',
        "transform.ts": 'displayLabel(relative(a,b)).startsWith("../");',
      }
    );
  }
);
withOxlint(
  "the current lexical binding decides path provenance across assignments and branches",
  async () => {
    await expectReports(
      config,
      {
        "alias.ts":
          'let item;item=path.relative(root,file);const earlier=item;item=label;earlier.startsWith("../");',
        "catch.ts":
          "let offset=label; try {work();}catch(err){offset=relative(a,b);} isAbsolute(offset);",
        "conditional.ts":
          'let value=pick?relative(a,b):label;ready&&(value=label);value==="..";',
        "declared.ts":
          "if(ready){for(var inside=relative(a,b); retry;)work();} isAbsolute(inside);",
        "else.ts":
          'let x=label;if(pick){x=relative(a,b);}else{x=realpathSync(file);}x.startsWith(root+"/");',
        "function.ts":
          "let x=relative(root,source);const clear=()=>{x=logical;}; isAbsolute(x);",
        "loop.ts":
          "let x=relative(root,file);while(retry)x=label;isAbsolute(x);",
        "optional.ts":
          'let x=relative(root,file); if(ready) x=label; x.startsWith("../");',
        "switch.ts":
          'let x=label;switch(k){case "file": const y=relative(a,b);x=y;}isAbsolute(x);',
        "ternary-consequent.ts":
          'let x=relative(a,b); const y=pick?x:(x=label); y==="..";',
        "ternary.ts":
          'let x=label; ready?x=resolve(file):x=label; x.startsWith(root+"/");',
      },
      {
        "block.ts": 'let x=relative(a,b);{const x=label; x.startsWith("../");}',
        "catch-name.ts":
          'let x=relative(a,b);try{} catch(x){ x.startsWith("../"); }',
        "cleared.ts": 'let x=relative(a,b); x=label; x.startsWith("../");',
        "exhaustive.ts":
          'let x=relative(a,b);if(pick)x=label;else x=resolve(b);x.startsWith("../");',
        "for.ts":
          "let x=relative(a,b); for(x=label;retry;) work(); isAbsolute(x);",
        "local.ts": "for(let x=relative(a,b);retry;) work(); isAbsolute(x);",
        "nested.ts":
          "let x=label;function set(){x=relative(a,b);}isAbsolute(x);",
        "reassigned.ts": 'let p=".."+sep;p="safe/";relative(a,b).includes(p);',
        "shadow.ts":
          "let name=relative(a,b); function run({name}){return isAbsolute(name);}",
        "sibling.ts":
          'let x=label;if(pick)x=relative(a,b);else x.startsWith("../");',
        "ternary-alternate.ts":
          'let x=label; const y=pick?x:((x=relative(a,b)),label); y==="..";',
      }
    );
  }
);

withOxlint(
  "separate path comparisons survive logical chain deduplication",
  async () => {
    const result = await lintFiles(config, {
      "bindings.ts":
        'const a=relative(x,y), b=relative(x,z);a===".." || ".."===a || b==="..";',
      "groups.ts":
        'const r=relative(x,y);(r===".." && ready) || (r===".." && fallback);',
      "mutation.ts":
        'let r=relative(a,b);r===".." || (r=relative(x,y), false) || ".."===r;',
      "polarity.ts": 'const r=relative(x,y);r===".." || r!==".." || ".."===r;',
      "statements.ts": 'const r=relative(x,y);r==="..";".."===r;',
    });
    expect(result.exitCode).toBe(1);
    expect(
      result.diagnostics.map((d) => path.basename(d.filename)).toSorted()
    ).toEqual(
      [
        "bindings.ts",
        "groups.ts",
        "mutation.ts",
        "polarity.ts",
        "statements.ts",
      ].flatMap((file) => [file, file])
    );
  }
);

withOxlint("parentheses do not split a logical chain", async () => {
  const result = await lintFiles(config, {
    "nested.ts": 'const r=relative(x,y);(r===".." || ".."===r) || r==="..";',
    "wrapped.ts": 'const r=relative(x,y);(r==="..") || ((".."===r));',
  });
  expect(result.exitCode).toBe(1);
  expect(
    result.diagnostics.map((d) => path.basename(d.filename)).toSorted()
  ).toEqual(["nested.ts", "wrapped.ts"]);
});

withOxlint(
  "destructured Node namespaces and static awaited imports retain provenance",
  async () => {
    await expectReports(
      config,
      {
        "common-namespace.cjs":
          'const ns=require("node:path");const {relative:diff}=ns;diff(a,b).startsWith("../");',
        "default.ts":
          'import path from "node:path";const {relative}=path;relative(a,b).startsWith("../");',
        "destructured-fs.ts":
          'import fs from "node:fs";const {promises}=fs;(await promises.realpath(file)).startsWith(root+"/");',
        "destructured-path.cjs":
          'const p=require("node:path");const {posix}=p;const {relative:diff,sep:s}=posix;diff(a,b).startsWith(".."+s);',
        "dynamic.ts":
          'const path=await import("node:path");path.relative(root,file).startsWith("../");',
        "filesystem.ts":
          'const {realpath:canonical}=await import("node:fs/promises");(await canonical(file)).startsWith(base+"/");',
        "posix.ts":
          'import * as ns from "node:path";const p=ns.posix; const {relative:diff,sep:s}=p;diff(a,b).startsWith(".."+s);',
        "variant.ts":
          'const p=await import("path");const {relative:diff}=p.win32;diff(a,b)==="..";',
      },
      {
        "cycle.ts": 'const {relative:r}=p, p=r;r(a,b).startsWith("../");',
        "foreign.ts":
          'const {relative}=await import("./labels");relative(a,b).startsWith("../");',
        "mutable.ts":
          'import p from "path";let {relative}=p;relative=label;relative(a,b)==="..";',
        "shadow.ts":
          'import p from "path";function f(p){const {relative}=p; relative(a,b)==="..";}',
        "unawaited.ts": 'const p=import("node:path");p.relative(a,b)==="..";',
        "unknown.ts": 'const p=await import(specifier);p.relative(a,b)==="..";',
        "variant-cycle.ts":
          'const {posix:p}=q, {posix:q}=p;p.relative(a,b).startsWith("../");',
      }
    );
  }
);

withOxlint(
  "for loops preserve both initial and subsequent path evidence",
  async () => {
    await expectReports(
      config,
      {
        "first.ts":
          'for(let dir=path.relative(root,file);dir;dir=path.dirname(dir)){if(dir==="..")break;}',
        "later.ts":
          'for(let dir=label;go();dir=path.relative(root,file)){if(dir==="..")break;}',
        "optional.ts":
          'let dir=path.relative(root,file);for(;go();dir=label){dir=other;}dir==="..";',
      },
      {
        "cleared.ts":
          'for(let dir=relative(a,b);go();dir=relative(c,d)){dir=label;dir==="..";}',
        "safe.ts": 'for(let dir=label;go();dir=path.dirname(dir)){dir==="..";}',
      }
    );
  }
);
