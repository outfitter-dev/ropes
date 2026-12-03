import type { SourceFile } from "../src/types.ts";

const harness = `import {spawnSync} from "node:child_process";
import {cpSync, mkdtempSync} from "node:fs";
import path from "node:path";
const repo = path.join(import.meta.dirname, "..");
const fixture = path.join(repo, "test/consumer");
const work = mkdtempSync("temporary");
const app = path.join(work, "app");
cpSync(fixture, app, {recursive:true});
function run(command, args, cwd) {
  const result = spawnSync(command, args, {cwd, stdio:"inherit"});
  if (result.status !== 0) { throw new Error("failed"); }
}
const lintFixtures = ["good", "label"];
for (const name of lintFixtures) {
  cpSync(path.join(app,"lint",\`\${name}.tsx.txt\`), path.join(app,"lint",\`\${name}.tsx\`));
}
run("bunx", ["oxlint","--config","lint/oxlint.json","lint/good.tsx"], app);
for (const [name, rule] of [["label","icon-button-label"]]) {
  const result = spawnSync("bunx", ["oxlint","--config","lint/oxlint.json","--format","json",\`lint/\${name}.tsx\`], {cwd:app,encoding:"utf8"});
  const report = JSON.parse(result.stdout);
  if (result.status !== 1 || report.diagnostics.length !== 1 || report.diagnostics[0]?.code !== \`parks(\${rule})\`) { throw new Error("wrong diagnostic"); }
}
`;

export const fixtureFiles = (): SourceFile[] => [
  {
    content:
      '{"name":"@example/ui","exports":{"./oxlint":"./oxlint/index.mjs"}}',
    path: "packages/ui/package.json",
  },
  {
    content:
      'import label from "./label.mjs"; export default {meta:{name:"parks"},rules:{"icon-button-label":label}};',
    path: "packages/ui/oxlint/index.mjs",
  },
  {
    content:
      'export default {create(context){return {JSXElement(node){context.report({node,message:"Name the icon button."});}}}};',
    path: "packages/ui/oxlint/label.mjs",
  },
  { content: harness, path: "scripts/consumer.ts" },
  {
    content: JSON.stringify({
      jsPlugins: ["@example/ui/oxlint"],
      overrides: [
        { files: ["**/*.tsx"], rules: { "parks/icon-button-label": "error" } },
      ],
    }),
    path: "test/consumer/lint/oxlint.json",
  },
  {
    content: '<Button aria-label="Save"><Icon /></Button>',
    path: "test/consumer/lint/good.tsx.txt",
  },
  {
    content: "<Button><Icon /></Button>",
    path: "test/consumer/lint/label.tsx.txt",
  },
];

export const changeFile = (
  files: SourceFile[],
  path: string,
  change: (text: string) => string
) =>
  files.map((file) =>
    file.path === path ? { ...file, content: change(file.content) } : file
  );
