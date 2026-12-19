import { expect } from "bun:test";
import path from "node:path";

import { expectReports, lintFiles, withOxlint } from "./subprocess-fixture.ts";

const config = {
  categories: { correctness: "off" },
  rules: { "ropes/no-one-shot-process-gone": "error" },
};

withOxlint(
  "process-exit assertions follow the callbacks they invoke",
  async () => {
    const invalid = {
      "alias.ts":
        "const probe = () => process.kill(pid, 0); const gone = probe as () => void; expect(<Callback>gone).toThrow();",
      "argument.ts":
        "const probe = (value = process.kill(pid, 0)) => value; expect(() => { probe(1); probe(); }).toThrow();",
      "call.ts":
        "const probe = () => process.kill(pid, 0); const alias = probe; expect(() => alias()).toThrow();",
      "captured.ts":
        "const probe = () => process.kill(pid, 0); const gone = probe; function check(probe) { expect(gone).toThrow(); }",
      "default.ts":
        "const probe = (value = process.kill(pid, 0)) => value; expect(probe).toThrow();",
      "direct.ts": "expect(() => process.kill(pid, 0)).toThrowError();",
      "hoisted.ts":
        "expect(gone).toThrowError(); function gone() { process.kill(pid, 0); }",
      "immediate.ts": "expect(() => (() => process.kill(pid, 0))()).toThrow();",
      "inner.ts":
        "expect(() => { function check(){ process.kill(pid, 0) } check(); }).toThrow();",
      "overload.ts":
        "function probe(): void; function probe(id: number): void; function probe(id = pid) { process.kill(id, 0); } expect(() => probe()).toThrow();",
    };
    await expectReports(config, invalid, {
      "cycle.ts":
        "const a = () => b(); const b = () => a(); expect(a).toThrow();",
      "deferred.ts":
        "expect(() => { const probe = () => process.kill(pid, 0); fail(); }).toThrow();",
      "generator.ts":
        "expect(() => (function* () { process.kill(pid, 0); })()).toThrow();",
      "poll.ts": "await expectProcessGone(pid);",
      "reassigned.ts":
        "let probe = () => process.kill(pid, 0); probe = fail; expect(probe).toThrow();",
      "returned.ts": "expect(() => () => process.kill(pid, 0)).toThrow();",
      "shadow.ts":
        "const probe = () => process.kill(pid, 0); function check(probe) { expect(() => probe()).toThrow(); }",
      "signal.ts": "expect(() => process.kill(pid, 1)).toThrowError();",
      "spread.ts":
        "expect(() => ((value = process.kill(pid, 0)) => value)(...[1])).toThrow();",
      "supplied.ts":
        "expect(() => ((value = process.kill(pid, 0)) => value)(1)).toThrow();",
    });
  }
);

withOxlint("long callback chains and aliases terminate on cycles", async () => {
  const length = 4096;
  const chain = Array.from(
    { length },
    (_, i) => `const probe${i + 1} = () => probe${i}();`
  ).join("\n");
  const invoke = `${chain}\nexpect(probe${length}).toThrow();`;
  const result = await lintFiles(config, {
    "alias-cycle.ts": "const a = b; const b = a; expect(a).toThrow();",
    "chain.ts": `const probe0 = () => process.kill(pid, 0);\n${invoke}`,
    "cycle.ts": `const probe0 = () => probe${length}();\n${invoke}`,
  });
  expect(result.exitCode).toBe(1);
  expect(result.diagnostics.map((d) => path.basename(d.filename))).toEqual([
    "chain.ts",
  ]);
});

withOxlint(
  "assertions distinguish lexical values and invoked arguments",
  async () => {
    const invalid = {
      "alias.ts":
        "const check = expect; const p = process; check(() => p.kill(pid, 0)).toThrow();",
      "argument.ts":
        "const invoke = (f) => f(); const probe = () => process.kill(pid, 0); expect(() => { invoke(safe); invoke(probe); }).toThrow();",
      "default.ts":
        "const probe = (signal = 0) => process.kill(pid, signal); expect(probe).toThrow();",
      "factory-capture.ts":
        "const make = cb => () => cb(); expect(() => make(() => process.kill(pid, 0))()).toThrow();",
      "factory.ts":
        "const make = () => () => process.kill(pid, 0); expect(() => make()()).toThrow();",
      "imports.ts":
        "import { expect as check } from 'bun:test'; import proc from 'node:process'; check(() => proc.kill(pid, 0)).toThrow();",
      "inline.ts":
        "const invoke = (f) => f(); expect(() => invoke(() => process.kill(pid, 0))).toThrow();",
      "void.ts":
        "const probe = (value = process.kill(pid, 0)) => value; expect(() => probe(void 0)).toThrow();",
    };
    await expectReports(config, invalid, {
      "deferred.ts":
        "const save = (f) => list.push(f); expect(() => save(() => process.kill(pid, 0))).toThrow();",
      "expect.ts":
        "function check(expect) { expect(() => process.kill(pid, 0)).toThrow(); }",
      "imports-unrelated.ts":
        "import process from 'simulation'; expect(() => process.kill(pid, 0)).toThrow();",
      "process.ts":
        "function check(process) { expect(() => process.kill(pid, 0)).toThrow(); }",
      "signal.ts":
        "const probe = (signal = 0) => process.kill(pid, signal); expect(() => probe(1)).toThrow();",
      "undefined.ts":
        "function check(undefined) { const probe = (value = process.kill(pid, 0)) => value; expect(() => probe(undefined)).toThrow(); }",
    });
  }
);

withOxlint(
  "assertions follow reachable branches and lexical call arguments",
  async () => {
    const relay =
      "const relay=(fn,arg)=>fn(arg), invoke=cb=>cb(), ignore=()=>{}, safe=()=>{}, probe=()=>process.kill(pid,0);";
    const invalid = {
      "common-alias.cjs":
        "const {expect:check} = require('@jest/globals'); check(() => process.kill(pid, 0)).toThrow();",
      "common.cjs":
        "const process = require('node:process'); expect(() => process.kill(pid, 0)).toThrow();",
      "forward.ts":
        "const probe = (signal=0) => process.kill(pid,signal); const run = signal => probe(signal); expect(run).toThrow();",
      "identity.ts":
        "const wrap=cb=>cb; expect(wrap(()=>process.kill(pid,0))).toThrow();",
      "pair.ts": `${relay}expect(()=>{relay(invoke,probe); relay(ignore,probe); relay(invoke,safe);}).toThrow();`,
      "reverse.ts": `${relay}expect(()=>{relay(invoke,safe); relay(ignore,probe); relay(invoke,probe);}).toThrow();`,
      "sibling.ts":
        "const run=signal=>{const probe=()=>process.kill(pid,signal); const check=()=>probe(); check();}; expect(()=>run(0)).toThrow();",
      "signal.ts":
        "const make = signal => () => process.kill(pid, signal); expect(make(0)).toThrow();",
      "truthy.ts":
        "const run=enabled=>enabled && process.kill(pid,0); expect(()=>run(true)).toThrow();",
    };
    await expectReports(config, invalid, {
      "branch.ts":
        "const probe=()=>process.kill(pid,0); const check=enabled=>enabled?probe():fail(); expect(()=>check(false)).toThrow();",
      "foreign.cjs":
        "const {expect}=require('./mock'); expect(()=>process.kill(pid,0)).toThrow();",
      "forward-safe.ts":
        "const probe=(n=0)=>process.kill(pid,n); const run=n=>probe(n); expect(()=>run(input)).toThrow();",
      "if.ts":
        "const run=enabled=>{if(enabled)process.kill(pid,0); else fail();}; expect(()=>run(false)).toThrow();",
      "logical.ts":
        "const run=enabled=>enabled && process.kill(pid,0); expect(()=>run(false)).toThrow();",
      "require.cjs":
        "function test(require){const process=require('process'); expect(()=>process.kill(pid,0)).toThrow();}",
      "safe-pair.ts": `${relay}expect(()=>{relay(invoke,safe); relay(ignore,probe);}).toThrow();`,
      "sibling-safe.ts":
        "const run=signal=>{const probe=()=>process.kill(pid,signal); const check=signal=>probe(); check(0);}; expect(()=>run(1)).toThrow();",
    });
  }
);

withOxlint(
  "recursive argument swaps do not enumerate permutations",
  async () => {
    const params = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const calls = params.slice(1).map((name, index) => {
      const args = [...params];
      args[index + 1] = params[index] ?? "";
      args[index] = name;
      return `permute(${args.join(",")});`;
    });
    const body = `function permute(${params.join(",")}) { ${calls.join("\n")} }`;
    const invoke = `expect(() => permute(${params.map((_, i) => i).join(",")})).toThrow();`;
    const result = await lintFiles(config, {
      "permutations.ts": `${body}\n${invoke}`,
    });
    expect(result.exitCode).toBe(0);
    expect(result.diagnostics).toEqual([]);
  }
);

withOxlint(
  "simple returns and literal loop conditions bound the executed body",
  async () => {
    const invalid = {
      "arrow.ts":
        "const make = signal => { return () => process.kill(pid, signal); }; expect(make(0)).toThrow();",
      "declared.ts":
        "function make(n){const probe = () => process.kill(pid,n); return probe;} expect(make(0)).toThrow();",
      "for-init.ts":
        "expect(()=>{for(process.kill(pid,0); false; next()) fail();}).toThrow();",
      "returned.ts": "expect(()=>{return process.kill(pid,0);}).toThrow();",
      "thrown.ts": "expect(()=>{throw process.kill(pid,0);}).toThrow();",
    };
    await expectReports(config, invalid, {
      "after-return.ts": "expect(()=>{return;process.kill(pid,0);}).toThrow();",
      "after-throw.ts":
        "expect(()=>{throw new Error(); process.kill(pid,0);}).toThrow();",
      "deferred.ts": "expect(()=>{return ()=>process.kill(pid,0);}).toThrow();",
      "for.ts":
        "expect(()=>{for(;false;process.kill(pid,0)) fail();}).toThrow();",
      "nonzero.ts":
        "function make(n){ return ()=>process.kill(pid,n); } expect(make(1)).toThrow();",
      "while.ts": "expect(()=>{while(false)process.kill(pid,0);}).toThrow();",
    });
  }
);

withOxlint(
  "only the selected callback in a known expression executes",
  async () => {
    const defs = "const unsafe=()=>process.kill(pid,0), safe=()=>{};";
    const invalid = {
      "alias.ts": `${defs}const selected=true?unsafe:safe;expect(selected).toThrow();`,
      "callee.ts": `${defs}expect(()=>(false?safe:unsafe)()).toThrow();`,
      "factory.ts": `${defs}const make=n=>n?unsafe:safe;expect(make(true)).toThrow();`,
      "inline.ts": `${defs}expect(true?()=>process.kill(pid,0):safe).toThrow();`,
      "logical.ts": `${defs}const probe=true&&unsafe;expect(probe).toThrow();`,
      "nested-logic.ts": `${defs}expect((false||true)&&unsafe).toThrow();`,
      "nested.ts": `${defs}expect((true?true:false)?unsafe:safe).toThrow();`,
      "nullish.ts": `${defs}expect(null??unsafe).toThrowError();`,
      "repeated.ts": `${defs}const ok=false||true;expect((ok&&ok)?unsafe:safe).toThrow();`,
    };
    await expectReports(config, invalid, {
      "cycle.ts": `${defs}const x=true?y:unsafe,y=x;expect(x).toThrow();`,
      "deferred.ts": `${defs}expect(()=>(true?unsafe:safe)).toThrow();`,
      "inactive.ts": `${defs}expect(false?unsafe:safe).toThrow();`,
      "logical-safe.ts": `${defs}expect(false&&unsafe).toThrow();`,
      "nested-cycle.ts": `${defs}const x=y?true:false,y=x;expect(x?unsafe:safe).toThrow();`,
      "nested-safe.ts": `${defs}expect(()=>{if((false||false)&&true)unsafe();}).toThrow();`,
      "unknown.ts": `${defs}expect(choose?unsafe:safe).toThrow();`,
    });
  }
);

withOxlint(
  "selectors, import-equals, and constructors are resolved for probes",
  async () => {
    const invalid = {
      "class-ctor.ts":
        "class Probe { constructor() { process.kill(pid, 0); } } expect(() => new Probe()).toThrow();",
      "class-expr.ts":
        "expect(() => new (class { constructor(signal = 0) { process.kill(pid, signal); } })()).toThrow();",
      "class-overload.ts":
        "class Probe { constructor(); constructor(n: number); constructor(n = 0) { process.kill(pid, n); } } expect(() => new Probe(0)).toThrow();",
      "default-selector.ts":
        "const probe = (signal = true ? 0 : 1) => process.kill(pid, signal); expect(probe).toThrow();",
      "expect-equals.ts":
        "import check = require('expect'); check(() => process.kill(pid, 0)).toThrow();",
      "expect-selector.ts":
        "(false || expect)(() => process.kill(pid, 0)).toThrow();",
      "fn-ctor.ts":
        "function Probe() { process.kill(pid, 0); } expect(() => new Probe()).toThrow();",
      "inline-ctor.ts":
        "expect(() => new (function () { process.kill(pid, 0); })()).toThrow();",
      "process-equals.ts":
        "import proc = require('node:process'); expect(() => proc.kill(pid, 0)).toThrow();",
      "process-selector.ts":
        "expect(() => (true ? process : other).kill(pid, 0)).toThrow();",
      "signal-arg.ts":
        "const probe = (signal) => process.kill(pid, signal); expect(() => probe(true ? 0 : 1)).toThrow();",
      "signal-selector.ts":
        "const sig = false || 0; expect(() => process.kill(pid, sig)).toThrow();",
      "undefined-selector.ts":
        "const probe = (value = process.kill(pid, 0)) => value; expect(() => probe(true ? undefined : 1)).toThrow();",
    };
    await expectReports(config, invalid, {
      "arrow-ctor.ts":
        "expect(() => new (() => process.kill(pid, 0))()).toThrow();",
      "class-nonzero.ts":
        "class Probe { constructor(n = 0) { process.kill(pid, n); } } expect(() => new Probe(1)).toThrow();",
      "class-unused.ts":
        "expect(() => { class Probe { constructor() { process.kill(pid, 0); } } fail(); }).toThrow();",
      "foreign-equals.ts":
        "import proc = require('./mock'); expect(() => proc.kill(pid, 0)).toThrow();",
      "inactive-process.ts":
        "expect(() => (false ? process : other).kill(pid, 0)).toThrow();",
      "inactive-signal.ts":
        "expect(() => process.kill(pid, false ? 0 : 1)).toThrow();",
    });
  }
);
