# Presets

Use `rope preset` to inspect preset files in a configured repository, or `rope preset list <name>` to inspect one preset. `rope preset add <name>` writes a selected active preset, and `rope preset update [name]` refreshes stale or missing files. Each operation accepts at most one preset name, and `add`, `adopt`, and `eject` require one. Add `--dry-run` to preview these writes. `rope preset adopt <name>` and `rope preset eject <name>` preview moving authored settings into `ropes.toml` or back into the tool’s root config. Apply either move with `--yes`. A repository with no policy starts with `rope init`. Legacy Cinch policy and managed paths stop the run with exit 2. Complete the manual cutover before using these commands. See [the cutover guide](config-migration.md).

A preset is a shared config that Ropes ships and keeps in a repository under `.ropes/generated/presets/`. The Markdown preset also has a generated layer at `.ropes/generated/rumdl.toml`, filled from `[tools.rumdl]` in `ropes.toml`, and a root `.rumdl.toml` that extends it. TypeScript root configs extend their presets directly. All of these files are committed, so the native tools can read them without Ropes installed. Put repository policy in `ropes.toml` and leave managed copies to `rope doctor --fix`.

The first preset is `markdown`. See [markdown-standard.md](markdown-standard.md) for what it sets.

For the Oxlint preset, see [how to limit growth in large files](max-lines.md) with the native `max-lines` rule.

## Set a repository up

```sh
rope init
```

This is a dry run. It prints what Ropes would write and writes nothing. With no Ropes config it proposes a starting `ropes.toml`. It then proposes every preset that is switched on. A config that is already there is never rewritten.

```sh
rope init --yes
```

This writes the change. Running it again changes nothing.

Public `rope init` carries compatible markdownlint settings and supported file choices into its setup preview. Applying that setup preserves the old source config files, dependencies, scripts, and hooks. Review the generated setup before removing an old tool by hand. The JSON output is a fix report with `changed`, `diff`, `dryRun`, and `result`. See [the Markdown migration](markdown-standard.md#moving-from-markdownlint).

In a repository with a root `tsconfig.json`, `rope init` also offers `[lint]`, `[format]` and `[typescript]` tables, each under a comment that names the file that led to it. A tool that already has a config of its own (`oxlint.config.ts` or `.oxlintrc.json`, any Oxfmt config, a `[fmt]` table in the root bunfig, `tsconfig.json`) is switched on with `enabled = true` and keeps that config as it stands, so the first check reports what the repository's own setup reports. Add `preset = true` later to build on the shared preset. For the formatter, first move the options out of `[fmt]`, because `bun fmt` puts them ahead of any config file. A tool with no config gets `preset = true` and the root config that imports the preset. The shared lint and formatter presets import `ultracite`, the presets also import `oxlint` and `oxfmt`, and type-aware lint needs `tsrs`, so while any of those packages is missing `rope init --yes` shows the whole setup, names each package to add, writes nothing and exits 1. Install them and run it again. A repository with no `tsconfig.json` and none of those configs gets none of these tables. A config counts as building on the preset only when the tool's own check would read it that way: a real import or `extends`, not a mention in a comment. When `init` also carries a file choice from an old tool into `include`, it adds the files the offered checks read, so a Markdown-only choice does not leave the new checks with no source to read. The old tool's choice still stands for its own kinds of file.

| Flag | What it does |
| --- | --- |
| `--yes` | Writes the change. `-y` is the short form |
| `--dry-run` | States the default out loud. It only shows the change, and it wins over `--yes` |

Ropes never asks a question, so `init` behaves the same at a terminal, in a script and with `--json`.

## See what a repository has

```sh
rope preset
```

```text
markdown
  current  .ropes/generated/presets/rumdl.toml
  stale    .ropes/generated/rumdl.toml
  current  .rumdl.toml
```

| State     | Meaning                                                        |
| --------- | -------------------------------------------------------------- |
| `current` | The file matches what this Ropes ships                         |
| `stale`   | The file differs. `rope doctor --fix` rewrites it              |
| `missing` | The file is not there. `rope doctor --fix` writes it           |
| `blocked` | Ropes will not change the file by itself. The message says why |
| `off`     | The config switches the preset off, or has not asked for it    |
| `unknown` | The file could not be checked                                  |

The exit code is 0 when every file is current or off, 1 when one is stale, missing or blocked, and 2 when one is unknown.

Each file is judged by itself. A file that `exclude` covers is `blocked`, because Ropes cannot keep a file the config tells it to leave alone. `rope preset add` and `rope preset update` then write nothing and exit 2, naming the file and the setting, so a preset is never half written. `rope init` plans first for the same reason: when the plan cannot be made, it writes no config either.

Some presets are on unless the config switches them off, such as `markdown`. Others are off until the config asks for them with `preset = true`: `lint`, `format` and `typescript`, which only a TypeScript repository wants. See [the TypeScript standard](typescript-standard.md). Asking `rope preset add` for one that is off writes nothing and says which setting switches it on.

## Add or update a preset

```sh
rope preset add markdown
rope preset update
rope preset update markdown --dry-run
```

`add` writes one preset's files. `update` rewrites what is behind, for one preset or for all of them. With no name it passes over a preset that is off, and naming one that is off is an error that says how to switch it on. `--dry-run` shows the diff and writes nothing. `rope doctor --fix` does what `preset update` does for every preset, and is the command to reach for once a repository is set up. To take a newer standard, upgrade Ropes and run it.

A preset that the config switches off is not written. Ropes names the setting to remove and does not edit a hand-written config.

## Move a tool's settings into the Ropes config, and back

A repository can state its Markdown rules in two places: `.rumdl.toml`, or the `[tools.rumdl]` table in the Ropes config. Both resolve the same. These two commands move the settings from one to the other.

```sh
rope preset adopt markdown
rope preset adopt markdown --yes
rope preset eject markdown --yes
```

`adopt` moves what `.rumdl.toml` states into `[tools.rumdl]`, regenerates `.ropes/generated/rumdl.toml` from it, and leaves `.rumdl.toml` as the one `extends` line Ropes keeps. `eject` is the way back: the table leaves the Ropes config and becomes a `.rumdl.toml` the repository owns, which still extends the generated file.

Both show the diff of every file and write nothing until `--yes` is given. `--dry-run` wins over `--yes`. After writing, the command checks that the setup is clean, and exits 1 when it is not. A second run finds nothing to move.

The settings move one layer up or down under the same layers as before, so the tool resolves the same before and after. A test runs `rumdl config` at each point and compares.

- Comments move with their settings. Where they cannot, the settings are written afresh and the comments that were lost are listed.
- A setting in `.rumdl.toml` that only repeats the layer below is left out, and the output names it.
- `adopt` stops, writes nothing and exits 1 when a setting is stated in both places with different values, or when the Ropes config already has a table for the same rule. It names the keys to settle by hand.
- `adopt` needs `.rumdl.toml` to extend the generated config already, and the preset under `.ropes/generated/presets/` to be the one this Ropes ships. When either is not so, run `rope doctor --fix` first.
- `eject` will not overwrite a `.rumdl.toml` the repository wrote. It will not create one beside a `rumdl.toml`, a `.config/rumdl.toml` or a `[tool.rumdl]` table in `pyproject.toml` either, because rumdl would stop reading that file. It stops on a table that sets `extends`.
- Neither command writes a file that is a link to somewhere outside the repository. That exits 2.
- When the files were written and Ropes could not check them afterwards, the command exits 2. When it checked them and they are not clean, it exits 1.

Markdown settings can move between `.rumdl.toml` and `[tools.rumdl]`. The `editor` and `install` names support adoption from `.editorconfig` and `bunfig.toml`. Ejecting either is manual. Even with `--yes`, `rope preset eject editor` and `rope preset eject install` return guidance without changing files. See [editor settings](editor-settings.md#adopting-a-file-later) and [install policy](install-policy.md).

## How this fits the plan

These commands have no way of their own to write a file. The preset files are steps in the plan, so `rope explain` lists them, `rope check` fails when one is behind, and `rope doctor --fix` writes them. `init` and `preset` run that same plan with the preset files as the selection. `rope fix` only checks them: see [Doctor](doctor.md).
