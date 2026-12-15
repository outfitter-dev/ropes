import { expect } from "bun:test";
import path from "node:path";

import { lintFiles, withOxlint } from "./subprocess-fixture.ts";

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
    const result = await lintFiles(config, {
      ...invalid,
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
    expect(result.exitCode).toBe(1);
    expect(
      result.diagnostics.map((d) => path.basename(d.filename)).toSorted()
    ).toEqual(Object.keys(invalid).toSorted());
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
    const result = await lintFiles(config, {
      ...invalid,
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
    expect(result.exitCode).toBe(1);
    expect(
      result.diagnostics.map((d) => path.basename(d.filename)).toSorted()
    ).toEqual(Object.keys(invalid).toSorted());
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
