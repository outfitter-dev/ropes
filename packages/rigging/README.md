# Rigging

The goal of using Rigging is to need it less. Use the inspection to find where a rule needs examples or a test deserves a closer look. Give the repository’s ordinary lint or tests a case that catches the next regression. Keep a test when it protects behavior the rule cannot verify.

Rigging reads repository files to inspect ast-grep rule examples and messages, Oxlint plugin registrations and RuleTester case declarations, expected diagnostic message IDs, and native suppression reasons. It requires Bun 1.4.4 or newer. It ships ESM TypeScript source and provides the `rigging` executable and the `@ropes/rigging` import.

`@ropes/rigging@0.2.0` is published on npm under `latest` (with `inspectFiles`, suppression clustering, sharpened `source-text-test` detection for `@ropes/core` / `@ropes/cli`, and standalone `--audit-brief` and `--audit-brief-md` support). Add the exact pin and commit the dependency pin and lockfile.

```sh
bun add --dev --exact @ropes/rigging@0.2.0
./node_modules/.bin/rigging /path/to/repository --json
```

From a source checkout, use `bun run rigging /path/to/repository --json`.

The public API returns the same report without printing it.

```ts
import { inspect, type Report } from "@ropes/rigging";

const report: Report = await inspect("/path/to/repository");
```

TypeScript consumers need Bun's types (`@types/bun`) and a module resolution mode supporting TypeScript source imports, such as `Bundler`.

Findings include the rule, file, line, column, and next action. Exit codes are 0 for no findings in the inspected scope, 1 for findings, and 2 for incomplete inspection. The JSON report records which rules and source files were inspected, skipped directories and links, limitations, and errors. An empty inspection explicitly reports zero inspected files.

Rigging reads source files as data. Rule examples are checked for presence. The repository's own test command runs them. Every inspection lists its supported formats so results can be interpreted against the actual coverage.

## Supported checks

- Ast-grep YAML rules discovered through `sgconfig.yml` or `sgconfig.yaml` `ruleDirs`, Ropes `ropes.toml` local rule directories, or Ropes shipped `pack.toml` directories. Valid and invalid examples are matched by rule ID within their declared test configuration or the shipped Ropes layout.
- A diagnostic `message` on each discovered rule.
- Reasons on native oxlint and TypeScript suppression comments in TypeScript and JavaScript, and rumdl-compatible directives in CommonMark HTML comments. Parsers distinguish source comments from string literals, code fences, and HTML attributes.

Public oxlint exports with literal rule registrations can also be inspected. The JSON report's `coverage.javascriptRules` records the registration and diagnostic locations, the source fixture, the harness call location, and whether each declared fixture exists. Text output reports diagnostic status and the two kinds of example declarations.

Local plugin declarations in `oxlint.config.js`, `.mjs`, `.ts`, or `.mts` are also discovered when `jsPlugins` contains literal `{ name, specifier }` entries. The config must export a literal object, directly or through `defineConfig` imported from `oxlint`. Relative specifiers resolve from the config directory to source files inside the inspected repository. Rules use the configured namespace, and the report includes the configuration location. This establishes a local declaration. Effective enablement through inherited settings, ignore patterns and overrides remains unknown. CommonJS configuration files and exports, ambiguous properties, computed entries and dynamic wrappers remain outside this discovery shape.

The first supported consumer harness copies a source fixture tree into a temporary app, copies named fixtures into generated source files, runs a checked passing suite command, and loops through literal fixture/rule pairs. A failing declaration must check exit 1, exactly one diagnostic, and that diagnostic's exact rule code against the same subprocess result. Configuration must name the plugin and enable the rule for the generated fixture path. A passing fixture is suite evidence. The report does not attribute every part of that fixture to each enabled rule.

Direct top-level Oxlint `RuleTester.run` declarations also supply rule-specific inline case evidence. Rigging follows the runtime imports of `RuleTester` and the selected rule, then records source locations for literal `valid` and `invalid` arrays. Valid cases contain literal source strings or objects with literal `code`; invalid objects also declare a positive error count or literal diagnostic assertions. A recognized declaration with an absent or empty group produces a finding. Dynamic groups remain unknown. The JSON `ruleTester` entries carry each group's status and case locations. These declarations do not establish that the test was run or that a case triggers the intended diagnostic.

This is static declaration evidence. Arbitrary JavaScript factories, dynamic messages, other harness structures, inherited lint configs and ignore policies remain unknown. The inspector reads `.json` and source fixture files ending in `.ts.txt`, `.tsx.txt`, `.js.txt`, or `.jsx.txt` for those links. It never loads the target plugin or runs its tests. Missing declared fixture sources and demonstrably absent literal messages produce findings. Undiscovered associations produce explicit limitations.

Parks' `icon-button-label` rule and consumer fixtures at revision `db2b6210d23c122c3e28ec03c6c0aa502f2b995d` supply the controlled proof. Removing the literal diagnostic, passing fixture, or failing fixture separately demonstrates the corresponding report change. Removing the selected rule's association leaves its failing example unknown even if an unrelated test still exists. Running a repository's own consumer harness is still required to establish behavior.

Other source languages are outside this rule inspection. Model-backed judgment layers remain a later slice in the [Rigging design](https://linear.app/outfitter/document/design-rigging-89de1a74a00a).

## File selection

Rigging recursively reads supported TypeScript, JavaScript, Markdown, YAML, TOML and JSON files, plus JavaScript and TypeScript source fixture files ending in `.txt`. It skips symbolic links and directories named `.git`, `.jj`, `.repos`, `.worktrees`, `node_modules`, `dist`, `build`, and `coverage`. It includes supported files independently of the target repository's ignore configuration. The report lists skipped paths. Tests and configuration files are inspected as data, including untracked examples.

## Verification

```sh
bun test packages/rigging/tests
```

The fixtures exercise both a present problem and its corresponding correction. CLI tests verify read-only inspection, unknown arguments, empty scope, and unreadable inputs. Field trials use read-only copies of other repositories to establish coverage and inspect the findings before broader adoption.

Literal `messageId` expectations in recognized invalid RuleTester cases are compared with the imported rule's own unambiguous `meta.messages` keys. The metadata can be a literal object or a single `Object.freeze` call on a literal object, inside a direct default-exported rule or a local constant used only for its default export. The report lists declared keys and each expected ID with its source location and `declared`, `missing`, or `unknown` status. A missing ID produces a finding. Dynamic metadata, mutation, escapes, and ambiguous properties leave membership unknown. This comparison establishes that a declaration key exists. Expected text, interpolation, data, fixes, suggestions, effective configuration and runtime diagnostics remain unverified.

An inspection with zero supported JavaScript registrations reports that count and unknown plugin coverage explicitly, including when separate suppression findings exist.

## Distribution candidate

Run `bun run check:packed:rigging` from the workspace. The gate packs twice and compares hashes, verifies the archive allowlist, runs strict package lint, and installs the archive in a temporary project outside the workspace. That install checks the executable, exits 0/1/2, public API, strict consumer types, and read-only fixture behavior. Installation may fetch the declared third-party dependencies.

Set `RIGGING_PACKED_OUTPUT` to a new directory to retain `rigging.tgz` and `candidate.json`. Retention requires a clean committed tree. The manifest records the package version, intended tag, source commit, Bun version and SHA-256. Pull request CI retains those exact checked files as `rigging-npm-candidate-<commit>-<attempt>`. Approve publication against that archive and its recorded source revision.

## Moving-fixture review prototype

Use `bun run rigging /path/to/repository --audit-brief --moving-fixtures` for exact per-site JSON evidence, or use `--audit-brief-md --moving-fixtures` for Markdown. This opt-in standalone advisory leaves ordinary inspection, core policy, findings counts and exit codes unchanged. The flag requires an audit-brief mode.

The `movingFixtures` array records each test location, expression, candidate kind, resolved producer identifier and source location, confidence and limitations. `arithmetic-fixture` means an arithmetic expression references a source constant or property, directly or through a test-local const alias; downstream assertion use is unproven. `derived-expectation` means a supported `expect` matcher takes an expected value derived from a source constant or property. These are review candidates: deriving boundary inputs from production limits may be intentional, and a shared expected value may encode a valid contract. Review whether a separately authored oracle matters before changing tests.

The prototype reads JavaScript/TypeScript as data using the existing TypeScript parser and symbol checker. Relative imports, source re-exports, imported aliases, namespaces and literal properties resolve against the inspected files. Symbol resolution distinguishes shadowed locals; prose, source-only arithmetic, imported functions and imports from test/fixture/mock paths are excluded. Producer classification uses path conventions, including `tests`, `__tests__`, `fixtures`, `__fixtures__`, `mocks`, named fixture/helper files and `.test`/`.spec` suffixes. These conventions can exclude production modules with those names.

Expected-value inspection supports `toBe`, `toEqual`, `toStrictEqual`, `toMatchObject`, numeric comparison matchers, `toContain`, `toHaveLength` and the value argument to `toHaveProperty`, including `.not`, `.resolves` and `.rejects`. Recognized harnesses are named `expect` imports (including aliases) from `bun:test`, `vitest` and `@jest/globals`, or an unbound global `expect`. Other harnesses, package/tsconfig aliases, dynamic properties, function results, malformed test files, runtime mutation and intent remain unknown. Alias traversal is bounded to 256 symbols; deeper chains remain unknown. A source barrel re-exporting a test/fixture module is conservatively excluded, even when that module exports an unrelated name. No target module or test is executed. The bounded synthetic tests live in `packages/rigging/tests/moving-fixtures.test.ts` and `packages/rigging/tests/cli-moving-fixtures.test.ts`.
