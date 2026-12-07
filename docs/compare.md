# Compare Ropes with the tools it replaces

Before Ropes replaces a tool's own command, see whether both check the same files and report the same problems. `rope compare` does two things.

- **Files.** It asks each tool for the files it would check when it runs by itself, sets that list beside the files the Ropes plan hands the same tool, and reports every file only one side checks.
- **Findings.** Where Ropes checks with a different engine than the repository used before, and the old tool is still set up, it runs both on the same files and reports every finding only one of them makes. See [findings from a replaced tool](#findings-from-a-replaced-tool).

```sh
rope compare
rope compare packages/app
rope compare --json
```

Omit paths to compare the workspace. Named paths narrow both sides: the tool is asked about those paths and the plan is resolved for them.

`compare` writes nothing. For the files comparison it runs no check. For the findings comparison it runs the two tools as checks only. It does not compare which rules are on. Use `rope check` to see the findings of the Ropes plan.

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

- its config is a script, which Ropes does not run to read;
- its config sets `fix` to anything but `false`, which would make it write;
- its config sets `outputFormatters`, which changes what it prints, or `noProgress`, which drops the count Ropes checks its reading against;
- its config sets `customRules`, `markdownItPlugins` or `modulePaths`, which have it load code from the repository;
- a folder between the root and a file of the run holds its own `.markdownlint-cli2` config or a config that is a script, which Ropes did not read;
- `markdownlint-cli2` is not installed in the repository or on `PATH`;
- its output could not be read in full. The count it prints must be the number of findings read.

A repository with no config at the root still gets the comparison when a folder above a file of the run holds one. Rules kept under `markdownlint-cli2` in `package.json` are used: the old linter reads them only when pointed at that table, so Ropes points it there.

A file the old config ignores gets no finding from the old linter, so every rumdl finding on it shows as an addition. Once the lists are settled, `rope init` retires the old config, as [the Markdown standard](markdown-standard.md) describes.

In the JSON report the comparison is under `findings`, one entry for each replaced tool, with `status` `same`, `additions`, `differs` or `incomplete`.

## Exit codes

| Exit code | Meaning |
| --- | --- |
| 0 | Every compared tool checks the same files both ways, and no replaced tool reports a finding Ropes does not. |
| 1 | At least one file is checked on one side only, or a replaced tool reports a finding Ropes does not. |
| 2 | A check is on and its tool's own list could not be read, the installed tool is not the one `check` would run, a replaced tool or its replacement could not be run and read, or the run was unusable. |

Incomplete takes precedence over a difference, as in [outcomes and exit codes](exit-codes.md).
