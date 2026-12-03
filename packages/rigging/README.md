# Rigging

Rigging reads repository files to inspect ast-grep rule examples and messages, and native suppression reasons. This first slice is private and runs with Bun 1.4.4 or newer from the Ropes checkout.

```sh
bun run rigging /path/to/repository
bun run rigging /path/to/repository --json
```

Findings include the rule, file, line, column, and next action. Exit codes are 0 for no findings in the inspected scope, 1 for findings, and 2 for incomplete inspection. The JSON report records which rules and source files were inspected, skipped directories and links, limitations, and errors. An empty inspection explicitly reports zero inspected files.

Rigging reads source files as data. Rule examples are checked for presence. The repository's own test command runs them. Every inspection lists its supported formats so results can be interpreted against the actual coverage.

## Supported checks

- Ast-grep YAML rules discovered through `sgconfig.yml` or `sgconfig.yaml` `ruleDirs`, Ropes `rope.toml` local rule directories, or Ropes shipped `pack.toml` directories. Valid and invalid examples are matched by rule ID within their declared test configuration or the shipped Ropes layout.
- A diagnostic `message` on each discovered rule.
- Reasons on native oxlint and TypeScript suppression comments in TypeScript and JavaScript, and rumdl-compatible directives in CommonMark HTML comments. Parsers distinguish source comments from string literals, code fences, and HTML attributes.

JavaScript lint plugin implementations and other source languages are outside the initial rule inspection. Source-text test candidates, recurring-reason groups, model judgments, and integration into `rope check` are later slices in the [Rigging design](https://linear.app/outfitter/document/design-rigging-89de1a74a00a).

## File selection

Rigging recursively reads supported TypeScript, JavaScript, Markdown, YAML and TOML files. It skips symbolic links and directories named `.git`, `.jj`, `.repos`, `.worktrees`, `node_modules`, `dist`, `build`, and `coverage`. It includes supported files independently of the target repository's ignore configuration. The report lists skipped paths. Tests and configuration files are inspected as data, including untracked examples.

## Verification

```sh
bun test packages/rigging/tests
```

The fixtures exercise both a present problem and its corresponding correction. CLI tests verify read-only inspection, unknown arguments, empty scope, and unreadable inputs. Field trials use read-only copies of other repositories to establish coverage and inspect the findings before broader adoption.
