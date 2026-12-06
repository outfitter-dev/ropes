# Compare the files a tool checks on its own

Before Ropes replaces a tool's own command, see whether both check the same files. `rope compare` asks each tool for the files it would check when it runs by itself, sets that list beside the files the Ropes plan hands the same tool, and reports every file only one side checks.

```sh
rope compare
rope compare packages/app
rope compare --json
```

Omit paths to compare the workspace. Named paths narrow both sides: the tool is asked about those paths and the plan is resolved for them.

`compare` runs no check and writes nothing. It reports files, not rules or findings. Use `rope check` to see findings.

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

## Exit codes

| Exit code | Meaning |
| --- | --- |
| 0 | Every compared tool checks the same files both ways. |
| 1 | At least one file is checked on one side only. |
| 2 | A check is on and its tool's own list could not be read, the installed tool is not the one `check` would run, or the run was unusable. |

Incomplete takes precedence over a difference, as in [outcomes and exit codes](exit-codes.md).
