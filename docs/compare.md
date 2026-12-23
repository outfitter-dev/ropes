# Compare Ropes with the tools it replaces

Before Ropes replaces a tool's own command, see whether both check the same files and report the same problems. `rope compare` does three things.

- **Files.** It asks each tool for the files it would check when it runs by itself, sets that list beside the files the Ropes plan hands the same tool, and reports every file only one side checks.
- **Findings.** Where Ropes checks with a different engine than the repository used before, and the old tool is still set up, it runs both on the same files and reports every finding only one of them makes. See [findings from a replaced tool](#findings-from-a-replaced-tool).
- **Rules.** For the same replaced tool, it reads the old config and reports every rule the two are set up differently for, so a finding only one of them makes has its reason beside it. See [rules of a replaced tool](#rules-of-a-replaced-tool).

```sh
rope compare
rope compare packages/app
rope compare --json
rope compare --allow-code config
```

Omit paths to compare the workspace. Named paths narrow both sides: the tool is asked about those paths and the plan is resolved for them.

`compare` writes nothing. For the files comparison it runs no check. For the findings comparison it runs the two tools as checks only. For the rules comparison it reads the old config as data and asks the tool Ropes runs for its settings. Use `rope check` to see the findings of the Ropes plan.

`compare` does not run code from the repository on behalf of a replaced tool unless you allow it for that run. See [allow a replaced tool to run the repository's code](#allow-a-replaced-tool-to-run-the-repositorys-code).

## The verdict

The report ends with one verdict for the whole comparison. In the JSON report it is `verdict`.

| Verdict | JSON value | Meaning |
| --- | --- | --- |
| Ready | `ready` | Every compared tool checks the same files both ways, and no replaced tool reports a finding Ropes does not. |
| Ready with additions | `ready-with-additions` | Ropes hands a tool a file the tool skips by itself, or reports a finding the replaced tool does not. Nothing the tools cover is lost. |
| Not ready | `not-ready` | A tool checks a file by itself that Ropes does not hand it, or a replaced tool reports a finding Ropes does not. |
| Incomplete | `incomplete` | Part of the comparison could not be made. |
| Nothing compared | `nothing-compared` | No tool was set beside the plan, so the run says nothing about readiness. |

A ready verdict speaks for the tools that were compared. When a check is on and its tool has no list to compare, the verdict line says it covers the compared tools only.

## What the report says

For each tool, the report gives the number of files both sides check and two lists.

- Files only the tool checks on its own. Each comes with the reason Ropes leaves it out.
- Files only Ropes hands to the tool. The tool takes these when Ropes names them, and does not find them when it walks the repository by itself.

| Reason | Meaning | What to change |
| --- | --- | --- |
| `excluded` | `exclude` in the Ropes config covers the file. | Take the file out of `exclude`. |
| `not-included` | `include` does not cover the file. The default `include` covers the file endings each enabled check reads. | Add the file to `include`. |
| `generated` | A `.gitattributes` file marks the file `linguist-generated`. | Nothing, when the file is generated output. Otherwise take the mark off. |
| `off` | The check is not switched on. | Set the check's `enabled` key to `true`. |
| `delegated` | `[delegates]` in the Ropes config hands this kind of check on the file to another tool. | Nothing, when that tool is meant to own the file. |
| `no-step` | Ropes plans the file and gives it to other checks only. | See `rope explain <file>`. |
| `unseen` | Ropes does not find the file, as with a file version control ignores. | Stop ignoring the file, or leave it unchecked. |

A file the tool's own config ignores is on neither list. Ropes plans no step of that tool for it, and `rope explain <file>` says so. See [a tool's own ignore settings](selection.md#a-tools-own-ignore-settings). A file that only Ropes hands to the tool is one the tool's own walk skips, such as a file in a folder whose name starts with a dot.

Plain output shows the first 20 paths of each list. `--json` prints every path. `rope schema compare` prints the JSON Schema of the report.

## Which tools are compared

A tool is compared when it can list the files it would check without checking them.

| Tool          | How it lists its files                      |
| ------------- | ------------------------------------------- |
| Oxlint        | `oxlint --debug=files`, from version 1.93.0 |
| The formatter | `bun fmt --list-files`                      |

A check that is on and whose tool has no such list is named as not compared, under `notCompared` in the JSON report, so a missing comparison is never read as a match. rumdl, Taplo, Lychee, the type check and the shipped rules are in this group today.

The reason `off` comes from the file's own policy, so an `[[overrides]]` entry that switches a check off for a folder is named for the files under it.

A list counts only from a tool `check` would run. When the installed tool does not meet the version the plan asks for, the comparison is incomplete and says why. With `--strict` that is the exact pin.

A check that is off is compared when its tool is installed, and every file the tool reads is reported with the reason `off`. When the tool is not installed either, the repository does not use it and the report leaves it out.

## Findings from a replaced tool

Oxlint and the formatter are the repository's own tools, started by Ropes with the repository's own config, so their findings are the same either way and only their files are compared. Markdown is different: Ropes checks it with rumdl, and a repository that comes from markdownlint has another engine's findings to account for.

When the repository still has a markdownlint config, `compare` runs `markdownlint-cli2` from the repository's own install and rumdl as `check` would run it, both on the Markdown files the plan hands to rumdl. It matches findings by file, line and rule ID, and reports three numbers. The Markdown check must be on, with `[markdown] enabled = true`: with no file handed to rumdl there is nothing to set beside the old linter.

- Findings both report.
- Findings only markdownlint reports. These are what the move would lose, and they make the comparison fail.
- Findings only rumdl reports. These are additions. They are listed, and they do not fail the comparison. `[rules.enforcement]` can hold them as advisory while they are cleared, as [portable enforcement](portable-enforcement.md) describes.

A rule reported twice on one line counts twice. A finding the two engines place on different lines shows on both lists.

The old linter is not run, and the comparison is incomplete with the reason, when:

- its config is a script, unless the run allows `config`;
- its config sets `fix` to anything but `false`, which would make it write;
- its config sets `outputFormatters`, which changes what it prints, or `noProgress`, which drops the count Ropes checks its reading against;
- its config sets `customRules`, `markdownItPlugins` or `modulePaths`, which have it load code from the repository, unless the run allows `extensions`;
- a folder between the root and a file of the run holds its own `.markdownlint-cli2` config, which Ropes did not read;
- a folder between the root and a file of the run holds a rules file that is a script, unless the run allows `config`;
- `markdownlint-cli2` is not installed in the repository or on `PATH`;
- its output could not be read in full. The count it prints must be the number of findings read.

A repository with no config at the root still gets the comparison when a folder above a file of the run holds one. Rules kept under `markdownlint-cli2` in `package.json` are used: the old linter reads them only when pointed at that table, so Ropes points it there.

A file the old config ignores gets no finding from the old linter, so every rumdl finding on it shows as an addition. Once the lists are settled, `rope init` retires the old config, as [the Markdown standard](markdown-standard.md) describes.

In the JSON report the comparison is under `findings`, one entry for each replaced tool, with `status` `same`, `additions`, `differs` or `incomplete`.

## Rules of a replaced tool

A finding only one linter makes usually comes from a rule only one of them runs, or an option they hold different values for. When the repository still has a markdownlint config, `compare` reads it and sets each rule it speaks about beside what rumdl resolves from the root: rumdl's defaults, with the repository's own rumdl config over them. It lists three kinds of difference.

- A rule one runs and the other does not: `MD013  on for markdownlint, off for rumdl`. In the old config a rule is off when it is set to `false`, or to a table whose `enabled` is `false`.
- A rule that is off for rumdl and that the old config does not name. markdownlint runs every rule its config leaves alone, so it runs this one if it has it.
- An option of a rule both run, with the two values: ``MD007  `indent` is 4 for markdownlint and 2 for rumdl``. Only options the old config states are compared, under the name rumdl gives them. rumdl is asked whether it has each option, so an option it does not have is reported below the list and never as a value rumdl leaves unset. The line limit of `MD013` is the one rumdl uses: the shared `line-length`, unless the rule sets another.

Below the list come the parts of the old config that could not be set beside a rule, such as a custom rule, a tag, an option rumdl has no equivalent for, or an `extends` that was not followed.

Rule differences explain the findings comparison and do not change the exit code. A difference that matters shows there as a finding only one linter reports. To close one, set the rule under `[tools.rumdl]` in the Ropes config, as [the Markdown standard](markdown-standard.md) describes.

Nothing runs markdownlint for this, so it works without `markdownlint-cli2` installed. rumdl is asked for its translation of the old config, its list of rules, its settings and the rules it runs from the root, and nothing is written to the repository. For the rules it runs, rumdl is handed an empty document and no file, and it prints the list itself, so its `enable` and `disable` lists, the `all` keyword, a rule's own `enabled` key and the rules it ships switched off are all read the way rumdl reads them. The Markdown check must be on, as for findings.

The rules are not compared, and the comparison is incomplete with the reason, when the old config is a script and the run does not allow `config`, when it could not be read, or when rumdl did not answer or could not read its own config. Five limits apply:

- Only the config at the root is read. A config in a folder below it is not.
- When the old config sets `default` to `false`, it runs only the rules it names. Rules it leaves out that rumdl runs are not listed one by one, and a note says so.
- rumdl has rules markdownlint does not. One of them that is switched off shows as a rule the old config does not name.
- When the rumdl config switches off every rule but the ones it names, with an `enable` list or with `all` in a `disable` list, the rules that are off and that the old config does not name are not listed one by one, and a note says so.
- A repository with no rumdl config has nothing to set the old config beside: rumdl then reads the markdownlint config itself, so the two are the same.

In the JSON report the comparison is under `rules`, one entry for each replaced tool, with `status` `same`, `differs` or `incomplete`, the `differences`, and the `notes`.

## Allow a replaced tool to run the repository's code

A markdownlint setup can hold code. The config itself can be a script (`.markdownlint-cli2.cjs`, `.markdownlint.mjs` and the like), and a config can name code for the linter to load: custom rules, markdown-it plugins and module paths. Starting the old linter on such a setup runs that code with your permissions. `compare` refuses to by default, and reports the comparison as incomplete with the reason.

`--allow-code` lets one run do it. Write the names after it:

```sh
rope compare --allow-code config
rope compare --allow-code config extensions
rope compare --allow-code markdownlint
```

| Name | What it allows |
| --- | --- |
| `config` | A config file that is a script. Ropes runs it in a Node process of its own to read what it exports, once for each comparison that needs it, and the old linter runs it when it starts. |
| `extensions` | Code a config names for the old linter to load: `customRules`, `markdownItPlugins` and `modulePaths`. |
| `markdownlint` | Both of the above, for markdownlint only. |

A kind applies to every replaced tool. A tool's name applies to that tool alone. An unknown name stops the run with exit code 2 and lists the built-ins and names defined by the repository. An empty flag also stops the run. Given more than once, the flag allows every name it was given. The flag belongs to `compare` only.

Every word after `--allow-code` is read as one name, up to the next option or `--`. A path there is not taken for a path: it is a name Ropes does not know, and the run stops. So is a word with a comma in it, since no name holds one. Put the command first, and paths before the flag or after `--`:

```sh
rope compare docs --allow-code config
rope compare --allow-code config -- docs
```

The names can also follow an equals sign, with commas between them. That form takes nothing else, so paths can follow it: `rope compare --allow-code=config,extensions docs`.

### Allowing specific files

A repository can give a short name to a set of files. Only a caller who explicitly selects that name grants permission for the comparison. Review the definition and the files it names before using it. A name can mean something different on another branch.

For example, a Markdown project uses a local rule in `.markdownlint-cli2.jsonc` and wants a comparison that runs only that custom rule.

```json
{ "customRules": ["./rules/no-todo.cjs"] }
```

In `ropes.toml`, add the following table alongside the existing `pilot = 0` marker.

```toml
[compare.allow-code.reviewed-docs.markdownlint]
extensions = ["rules/no-todo.cjs"]
```

Run `rope compare --allow-code reviewed-docs`. If the old config also names `./rules/other.cjs`, Ropes stops before starting the old linter and reports the missing permission. It cannot compare faithfully by silently dropping that rule.

- The table names the bundle and then the replaced tool. Names start with a lowercase letter or digit and may also contain hyphens. Built-in names are reserved. Use a separate table for each tool. A bundle cannot refer to another bundle.
- Each table needs a nonempty `config` list, a nonempty `extensions` list, or both. Write exact file paths from the repository root with forward slashes. Omit the leading `./` here. Globs, parent traversal, missing files and symbolic links cannot grant access.
- A `config` list can name individual scripts such as `.markdownlint.cjs`. A file-scoped `extensions` list works with explicit local `./` entries in `customRules` from a data config. A runner script, package name, plugin list or module search path cannot establish which extension file the linter will load. Ropes leaves that comparison incomplete.
- Selecting multiple names combines the files for each tool and kind. A broad built-in still allows its entire scope. For example, adding `--allow-code extensions` would allow all extensions, even when a narrower name was also supplied.
- This permission controls the files loaded directly. A permitted script can run arbitrary code, import other files or write to disk. Trust its dependencies as well. The flag applies only to replaced tools.

A run that was allowed code says so, whether or not anything needed it. The plain report names the flag as it was given and lists each file whose code ran, with the kind that let it. In the JSON report `allowedCode` holds the names given, and each entry under `findings` and `rules` has `ranCode`, a list of `file` and `kind`, when code ran for it. A file-scoped grant lists the direct custom-rule files. Broad `extensions` permission lists the config that names the code. A config script that failed is still listed, because it ran.

Three things stay as they are with the flag:

- A setup that would write, change the output or drop the count is still not run. For a config script, Ropes reads `fix`, `outputFormatters`, `noProgress` and the settings that name extensions from what the script exports, and a setting it cannot read as data counts as set. This is as good as the script is honest: a script that exports one thing to Ropes and another to the linter is not caught.
- A `.markdownlint-cli2` config in a folder below the root is still not read, script or not.
- `compare` itself writes nothing. Ropes cannot promise that for code it was told to run. Allow code only in a repository you trust.

With `config` allowed, the rules comparison reads the rules a config script exports the same way it reads a data file. A custom rule has no rumdl counterpart, so its findings show as findings only markdownlint reports, and the comparison is not ready until they are cleared or the rule is given up.

## Exit codes

| Exit code | Verdict                                           |
| --------- | ------------------------------------------------- |
| 0         | Ready, ready with additions, or nothing compared. |
| 1         | Not ready.                                        |
| 2         | Incomplete, or the run was unusable.              |

A file only Ropes hands to a tool is an addition and does not fail the comparison, the same as a finding only Ropes reports. The comparison is incomplete when a check is on and its tool's own list could not be read, when the installed tool is not the one `check` would run, when a replaced tool or its replacement could not be run and read, or when a replaced tool's rules could not be compared.

Incomplete takes precedence over a difference, as in [outcomes and exit codes](exit-codes.md).

## Account for existing gates during adoption

Name every adapter whose independent file coverage must be established before retiring an existing gate. Record gates that remain external with `--keep-gate`. Repeat either flag for more names.

```sh
rope compare --require-adapter oxlint --require-adapter bun-fmt --keep-gate tests
rope compare --require-adapter rumdl --json
```

The optional JSON `adoption` array lists each required adapter as `covered`, `gap`, or `unconfirmed`, and each external gate as `retained`. Missing comparison evidence, a comparison with zero files on the old side, or an incomplete comparison is unconfirmed and exits 2. Lost files or findings are gaps and exit 1. Incomplete evidence takes precedence. A retained gate records the caller's decision and makes no claim about its execution. A name cannot be required and retained in the same run.

For adapters that cannot independently list their files, including rumdl, coverage remains unconfirmed. Keep the existing gate until independent evidence establishes equivalence. When these flags are given, unconfirmed required gates make the verdict incomplete and coverage gaps make it not ready. The adoption inventory covers the gates the caller named, so inventory existing commands before relying on it. Named paths qualify at most those paths. No configuration or source files are written.

### Compare TypeScript project inputs

Run `rope compare --require-adapter bun-check --json` from a workspace with the type check enabled. With several entries in `typescript.projects`, each project gets rows of its own: its file list, its findings beside `tsc` on the same config, and its rule settings. Each row carries `project`, and the human report names the project after the tool. The adoption gate holds only when every project row holds. For each project, Ropes asks both `tsc` and `bun check --no-script` for their project inputs with `--listFilesOnly`. Both must list the same nonempty set of local TypeScript files. This includes transitive imports, tracked files under `node_modules` and ignored generated declarations. It excludes compiler libraries and untracked installed packages.

- With the default file selection, the requirement exposes missing TypeScript inputs in `toolOnly`, even when policy removes every TypeScript file. JSON data stays outside this comparison. The lists leave the plan unchanged. Without the requirement, this mode only compares diagnostics on selected files.
- With [a complete project](typescript-standard.md#check-complete-projects), the plan already includes the program's local inputs, including JSON. `compare` checks both compiler lists against that plan even when you omit the requirement. Use the requirement to record the adoption decision for `bun-check`. Check the overall verdict separately because other tools can have gaps.

Named or changed paths, additional project configs that neither `typescript.projects` nor `typescript.unchecked` names, references, missing generated types, unusable lists and unexplained imports outside the workspace prevent confirmation. Ropes looks for additional compiler configs beside inputs and in their parent directories, including configs ignored by Git. An unchanged Ropes compiler preset inherited by the root config only supplies options. A shared base config with an empty `include`, no `files` and no references lists no inputs, so it need not be named. A config that extends another must also set `files = []` itself, since an empty `include` does not clear inherited `files`. Name every project the native gate checks before changing that gate. Verify effective compiler options, build order and generation independently.

## Trace a Bun script before choosing gates

Run from the directory containing the root `package.json`. No Ropes configuration is required.

```sh
rope inventory
rope inventory quality --json
rope schema inventory
```

The first command traces `check`. The second selects `quality`. Supply one literal script name without paths or forwarded arguments. Inventory reads declarations without running scripts, wrappers or tools.

Inventory follows literal `bun run --cwd DIR NAME` and `bun --cwd DIR run NAME` calls relative to the calling package. Each directory must stay inside the starting directory, including intermediate segments before `..`. Inventory refuses symlinks and reads only regular files. It does not search for workspace members. Filters, computed paths and forwarded arguments remain unresolved. A chain such as `check > apps/demo/check > packages/ui/build` records where each script is defined. Cycle detection and the depth and step limits apply across packages.

Read the steps in order. Each keeps the script chain and command, including flags and paths. Inventory JSON now uses `schemaVersion: 9` for `script` and `steps`. Update strict v8 inventory readers using `rope schema inventory`. Plans, check results and error diagnostics remain at v8. Each step adds an `action` to the trace below.

| Action | What to do |
| --- | --- |
| `compare` | Compare a candidate such as `oxlint --no-ignore src`, `oxfmt --check .` or `bun check --no-script`. Verify the original scope and options independently. |
| `keep` | Retain external operations such as `bun test` and `skillset check`. |
| `existing` | Inspect an existing `rope check` invocation for its actual scope. |
| `review` | Resolve unknown commands, wrappers, shell logic and trace gaps manually. A wrapper may prepare files or preserve a scanner's exit code. |

Optional `obligations` identify work to inspect before replacing a command. A `prepare` hint points to the manifest declaring a pre-hook, `rm -rf`, a possible TypeScript project build or `next typegen`. For literal local shell script paths, inventory looks for a `rope check` pipeline (`report`) and a literal exit using the first captured Bash pipeline status (`preserve-exit`). Each hint includes the source path and, for wrapper evidence, the one-based line. The wrapper stays under review. Inspect the reporter and confirm which status reaches the caller. Missing hints do not rule out other obligations.

Exit 0 means the declarations were listed, including opaque commands. Missing definitions, cycles, invalid nested definitions and trace limits leave the report on stdout and exit 2. Invalid arguments, unreadable or malformed root manifests and invalid root definitions exit 2 with a diagnostic on stderr. No action establishes coverage or supplies options to `rope compare`.

Pass parsed package.json data to `tracePackageScript` from `@ropes/core`. It defaults to the `check` script. It reads no files and executes no commands.

```ts
import { tracePackageScript } from "@ropes/core";

const steps = tracePackageScript({
  scripts: {
    check: "bun run lint && bun test",
    lint: "oxlint --deny-warnings .",
    precheck: "test -d node_modules || ./scripts/bootstrap.sh",
  },
});
```

The trace lists the opaque bootstrap condition, the lint command under `["check", "lint"]`, then the test command. Each step records its script chain, command and status. It describes declared order assuming earlier steps succeed. A `command` can still invoke a wrapper with additional responsibilities. Review each one before choosing which gates to compare or keep.

The trace follows literal `bun run NAME` calls in one manifest, including pre and post hooks and repeated calls. It splits simple commands joined with `&&`. Quoting, conditional alternatives and other unsupported shell syntax leave the script body `opaque`. Forwarded script arguments and Bun invocations starting with options such as `bun --filter web lint` also stay opaque. Missing references, malformed values and recursion produce `missing`, `invalid` and `cycle` respectively. A chain deeper than 32 entries or expansion beyond 256 steps produces a `limit` marker. Resolve these gaps separately. No trace establishes coverage or changes a comparison verdict.
