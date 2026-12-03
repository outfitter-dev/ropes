import { expect, test } from "bun:test";

import { inspectJavaScript } from "../src/javascript.ts";
import { changeFile, fixtureFiles } from "./javascript-fixture.ts";

const rulePath = "packages/ui/oxlint/label.mjs";
const testPath = "packages/ui/oxlint/tests/label.js";
const selected = `const rule = {
  create(context) { return {Program(node) {context.report({node,messageId:chooseId()});}}; },
  meta: Object.freeze({messages:{label:"Name {{name}}."}})
}; export default rule;`;
const testSource = `import {RuleTester} from "oxlint/plugins-dev";
import selected from "../label.mjs";
const tester = new RuleTester({});
tester.run("label",selected,{valid:["valid"],invalid:[{code:"invalid",errors:[{messageId:"label",data:{name:"action"}}],output:null}]});`;
const files = () => [
  ...changeFile(fixtureFiles(), rulePath, () => selected),
  { content: testSource, path: testPath },
];
const inspect = (input = files()) => inspectJavaScript(input);

test("literal expected IDs bind to frozen metadata without verifying dynamic reporting", () => {
  const result = inspect();
  expect(result.rules[0]?.declaredMessages).toMatchObject({
    keys: [{ id: "label", location: { line: 3, path: rulePath } }],
    status: "known",
  });
  expect(result.rules[0]?.ruleTester[0]?.messageIds).toMatchObject([
    { id: "label", location: { line: 4, path: testPath }, status: "declared" },
  ]);
  expect(result.rules[0]?.diagnosticStatus).toBe("unknown");
  expect(result.findings).toEqual([]);
});

test("a nonexistent expected ID produces its own source finding", () => {
  const result = inspect(
    changeFile(files(), testPath, (value) =>
      value.replace('messageId:"label"', 'messageId:"typo"')
    )
  );
  expect(result.findings).toMatchObject([
    { line: 4, path: testPath, rule: "rigging/javascript-message-id" },
  ]);
  expect(result.rules[0]?.ruleTester[0]?.messageIds[0]?.status).toBe("missing");
});

test("ambiguous or mutable rule metadata keeps expected IDs unknown", () => {
  for (const change of [
    (value: string) =>
      value.replace("messages:{label:", "messages:{...other,label:"),
    (value: string) =>
      value.replace("messages:{label:", 'messages:{label:"First",label:'),
    (value: string) => value.replace("messages:{label:", "messages:{[key]:"),
    (value: string) =>
      value.replace("messages:{label:", "messages:{__proto__:"),
    (value: string) =>
      value.replace(
        "export default rule;",
        'rule.meta.messages.typo="later"; export default rule;'
      ),
    (value: string) => `const Object = fake; ${value}`,
    (value: string) =>
      value.replace(
        "export default rule;",
        "escape(rule); export default rule;"
      ),
    (value: string) =>
      value.replace(
        "create(context) {",
        'create(context) { this.meta.messages.typo="later";'
      ),
  ]) {
    const result = inspect(changeFile(files(), rulePath, change));
    expect(result.rules[0]?.declaredMessages.status).toBe("unknown");
    expect(result.rules[0]?.ruleTester[0]?.messageIds[0]?.status).toBe(
      "unknown"
    );
    expect(result.findings).toEqual([]);
  }
});

test("unsupported expectations and decoy source strings receive no ID credit", () => {
  for (const replacement of [
    "errors:1",
    'errors:[{message:"literal"}]',
    "errors:[{messageId:id}]",
  ]) {
    const result = inspect(
      changeFile(files(), testPath, (value) =>
        value.replace(
          'errors:[{messageId:"label",data:{name:"action"}}]',
          replacement
        )
      )
    );
    expect(result.rules[0]?.ruleTester[0]?.messageIds).toEqual([]);
    expect(result.findings).toEqual([]);
  }
  const result = inspect(
    changeFile(
      files(),
      testPath,
      () => `const example = ${JSON.stringify(testSource)};`
    )
  );
  expect(result.rules[0]?.ruleTester).toEqual([]);
});

test("absent messages in closed metadata is a known empty key set", () => {
  const result = inspect(
    changeFile(files(), rulePath, (value) =>
      value.replace(
        'messages:{label:"Name {{name}}."}',
        'docs:{description:"test"}'
      )
    )
  );
  expect(result.rules[0]?.declaredMessages).toEqual({
    keys: [],
    status: "known",
  });
  expect(result.findings).toHaveLength(1);
  for (const meta of [
    "...other",
    "__proto__: other",
    "get other(){return 1;}",
  ]) {
    const changed = inspect(
      changeFile(files(), rulePath, (value) =>
        value.replace('messages:{label:"Name {{name}}."}', meta)
      )
    );
    expect(changed.rules[0]?.declaredMessages.status).toBe("unknown");
    expect(changed.findings).toEqual([]);
  }
});

test("unrelated property names and Object reads do not hide literal metadata", () => {
  const result = inspect(
    changeFile(files(), rulePath, (value) =>
      value.replace(
        "create(context) {",
        "create(context) { Object.keys(context.options); const node={rule:1,Object:2}; node.rule; node.Object;"
      )
    )
  );
  expect(result.rules[0]?.declaredMessages.status).toBe("known");
  expect(result.rules[0]?.ruleTester[0]?.messageIds[0]?.status).toBe(
    "declared"
  );
});

test("numeric declaration keys use JavaScript property names and reject collisions", () => {
  const changed = changeFile(files(), rulePath, (value) =>
    value.replace("messages:{label:", 'messages:{123:"Reserved",label:')
  );
  const result = inspect(
    changeFile(changed, testPath, (value) =>
      value.replace('messageId:"label"', 'messageId:"123"')
    )
  );
  expect(result.rules[0]?.ruleTester[0]?.messageIds[0]?.status).toBe(
    "declared"
  );
  const collision = inspect(
    changeFile(changed, rulePath, (value) =>
      value.replace('123:"Reserved",', '123:"Reserved","123":"Duplicate",')
    )
  );
  expect(collision.rules[0]?.declaredMessages.status).toBe("unknown");
});
