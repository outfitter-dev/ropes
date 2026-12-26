# The TypeScript standard

Ropes ships three presets for a TypeScript repository: one for the linter, one for the formatter and one for the compiler. Each is a file Ropes keeps under `.ropes/generated/presets/`. The repository's own config extends it, so plain `oxlint`, `oxfmt`, `tsc` and an editor read the same rules Ropes does.

## Switch them on

The three presets are off until the Ropes config asks for them, because not every repository is TypeScript.

```toml
[lint]
preset = true

[format]
preset = true

[typescript]
preset = true
```

Each table is separate, so a repository can take one without the others. Then run `rope doctor --fix`, or `rope preset add lint` for one of them. `rope preset` lists a preset that is not asked for as `off`.

## The files

| Preset | Kept file | What it holds |
| --- | --- | --- |
| `lint` | `.ropes/generated/presets/oxlint.ts` | The Ultracite core rules, type-aware linting, the Node and Bun globals |
| `format` | `.ropes/generated/presets/oxfmt.ts` | The Ultracite formatter settings, and prose that is never hard-wrapped |
| `typescript` | `.ropes/generated/presets/tsconfig.json` | The strict compiler options: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and the rest |

Each file starts with a comment that says Ropes manages it. `rope check` and `rope doctor` report a copy that is missing or was edited, and `rope doctor --fix` rewrites it. `rope fix` never writes it.

The lint and formatter presets import from `ultracite`, so the repository needs `ultracite`, `oxlint` and `oxfmt` as dev dependencies.

The presets are written for `ultracite` 8.1.1. `rope check` and `rope doctor` report a finding on a kept preset when `ultracite` is not installed, is older than that, or is another major version. A later release of the same major passes. The same finding names `oxlint` or `oxfmt` when a kept preset imports one that is not installed; that message names no version. Ropes does not install it, so the finding is not one `doctor --fix` can clear: install the version the message names.

The lint preset also turns on type-aware rules, which Oxlint runs through a separate engine it does not ship: the `tsrs-lint` command from `tsrs`, or `tsgolint` from `oxlint-tsgolint`. Without one, lint cannot start and `rope check` is incomplete. `rope check` and `rope doctor` report a finding on the kept lint preset when Oxlint would find neither, and the message names the package and version to add. Ropes looks where Oxlint looks: the path in `OXLINT_TSGOLINT_PATH` when that is set, then `node_modules/.bin` at or above the repository, then `PATH`. Any version passes, since which release serves is between Oxlint and the engine. A root `oxlint.config.ts` that sets `typeAware: false` needs no engine. Ropes reads that file as text and does not run it, so only the plain form counts: `options: { typeAware: false }` written out, with nothing spread into `options` and no other mention of `typeAware` in the file. Anything else is taken as on.

## Extend them

The root configs stay the repository's own, and each must build on its preset while the preset is on. `rope check` and `rope doctor` report one that does not.

- A root config that is missing is written by `rope doctor --fix`, as the smallest file that uses the preset. It will not write `oxlint.config.ts` beside an `.oxlintrc.json`, or `oxfmt.config.ts` beside an `.oxfmtrc.json`, `.oxfmtrc.jsonc` or `oxfmt.config.mts`. It names the file that is there.
- A `tsconfig.json` with no `extends` gets the key from `rope doctor --fix`, as its first, and nothing else in the file changes. One that already extends something else is reported and left alone, because the order of the two decides which wins: make `extends` a list with the preset first.
- An `oxlint.config.ts` or `oxfmt.config.ts` that does not import the preset is reported with the lines to add. Ropes does not rewrite a module a person wrote. The check is that the import is there. It does not prove the config uses it.
- Each root config imports its preset by the full file name, `.ts` included, because the tool loads the config as a module and finds the preset no other way. A repository that keeps its own `tsconfig.json` without `allowImportingTsExtensions` would fail the type check on that line (TS5097), so the type check leaves that one error out, on that one import. The same error on any other import in the file is reported, and so is every other error.

Written by hand, they look like this.

```ts
// oxlint.config.ts
import { defineConfig } from "oxlint";

import preset from "./.ropes/generated/presets/oxlint.ts";

export default defineConfig({
  extends: [preset],
  // This repository's own rules go here.
});
```

```ts
// oxfmt.config.ts
import { defineConfig } from "oxfmt";

import preset from "./.ropes/generated/presets/oxfmt.ts";

export default defineConfig({ ...preset });
```

```json
{
  "extends": "./.ropes/generated/presets/tsconfig.json",
  "include": ["packages/*/src/**/*.ts"]
}
```

The compiler preset states no `include`, because which files are the project is the repository's to say. Add the kept `.ts` presets to `include` when the config files themselves are type checked.

## Run the linter, the type check and the formatter

Keeping a preset and running a tool are separate switches. To have `rope check` and `rope fix` run Oxlint, the type check and the formatter, switch them on:

```toml
[lint]
enabled = true
preset = true

[format]
enabled = true
preset = true

[typescript]
enabled = true
preset = true
```

`rope explain <file>` then shows the steps, and [adapters](adapters.md) says how each runs. A config that states no `include` covers every kind of file these tools read, so the formatter also formats JSON, YAML, Markdown and TOML. A config that states `include` has to name the files, such as `**/*.ts`. See [selecting files](selection.md).

## Check complete projects

By default, `typescript.enabled = true` checks the TypeScript files selected by Ropes. If a selected file imports another file outside that selection, a diagnostic in the import can be missed. To use the compiler's own input list instead, name one or more compiler configs in `ropes.toml`.

```toml
[typescript]
enabled = true
projects = ["tsconfig.json"]
required_inputs = ["dist/types/index.d.ts"]
```

`required_inputs` is optional. List each exact repository-relative path that the build must supply, using forward slashes. Each path must belong to at least one named project, and every project that lists it keeps requiring it. A compiler glob can quietly match fewer files in an unbuilt checkout. Requiring a path makes an absent file or a file outside the program an incomplete check. The list establishes membership only. The build still owns generating the files and verifying their freshness.

Run these commands from a prepared checkout, without paths or `--changes`. Those run every other check on the files you select but leave the projects out, since a project can only be checked whole. The output then says that types were not checked, and `--json` lists the projects under `plan.selection.omittedProjects`. A clean partial run is not a type check, so keep a full `rope check` in CI.

```sh
rope explain --json
rope check
rope compare --require-adapter bun-check --json
```

Look for the `bun-check` batch with `project` set to `tsconfig.json` in the explanation. Its `paths` list includes imported TypeScript, local declarations and JSON data, even when Git ignores an input. Installed dependencies and compiler libraries stay outside the local count. A local TypeScript file outside this program has no project step. Other adapters keep their own selection.

Bun lists the inputs during planning. It checks the project in one invocation with the root compiler options and `--noCheck false` so a transpilation-only setting cannot disable the check. The check revalidates its own input list. `fix` runs the same read-only check. A missing prerequisite, an unreadable or empty program, a change in membership or a policy that removes an input exits 2. If you set `include`, it must cover every input, including JSON and generated files.

Each entry in `projects` is a local compiler config, such as `tsconfig.json` or `packages/core/tsconfig.json`, and each one runs as its own check. A file read by two projects gets one step per project, so a pass in one project never stands in for a finding or a missing run in another. If any named project cannot be listed, the run stops with exit 2. A compiler config that no entry names, found beside an input or in a parent directory, still stops the run. Name it, keep its native gate, or list it in `unchecked` to leave it out on purpose, as with an editor-only test config:

```toml
[typescript]
enabled = true
projects = ["packages/core/tsconfig.json"]
unchecked = ["packages/core/tsconfig.tests.json"]
```

Each `unchecked` entry must exist on disk, even if Git ignores it, and must not also be in `projects`. Ropes checks nothing in it, so keep any gate it still needs. A shared base config with an empty `include`, no `files` and no references lists no inputs and need not be named. A config that extends another must also set an empty `files` list itself, since an empty `include` does not clear inherited `files`. Project references and composite builds require separate checks. Keep their native gates. Use the ordinary explanation to list inputs. A static trace and an immutable cleanup scan cannot establish a compiler project from a static file list.

## Migrating from `tsc` and framework codegen

Use `rope compare` before retiring `tsc`. Ropes runs `tsc --noEmit --incremental false --pretty false` read-only beside `bun check`, compares diagnostics per selected file and calls out project `references` (`tsc -b`) and sibling test configs such as `tsconfig.tests.json`. With named projects, [require independent project coverage](compare.md#compare-typescript-project-inputs) to catch imports and generated declarations missing from the selection. Check compiler versions, options and any additional projects separately before changing the existing gate.

Framework type generation (such as `next typegen`, `svelte-kit sync`, `nuxt prepare`, `astro sync`, or `react-router typegen`) stays in the repository's task runner—read-only `rope check` never invokes codegen or writes generated files. When `tsconfig.json` references framework-generated types that are missing on disk, `bun-check` exits `2` (`incomplete`) naming the missing artifact and the exact pre-step command to run first.

Multi-package repositories using `tsc -b` with per-package `tsconfig.json` / `tsconfig.tests.json` files should verify every referenced project config with `rope compare` before retiring `tsc` so test-only compiler flags and composite build boundaries remain covered.
