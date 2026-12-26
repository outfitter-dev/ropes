# Selecting files

`explain`, `check` and `fix` take the same paths and turn them into the same list of files. This is provisional, like the plan it feeds.

## What you can pass

| You pass    | Ropes looks at                                  |
| ----------- | ----------------------------------------------- |
| Nothing     | The whole workspace: every file under the root. |
| A directory | Every file under that directory.                |
| A file      | That file.                                      |

A relative path is read from the directory you ran the command in, so `rope check .` inside `docs/` covers `docs/`. Run with no paths, Ropes covers the whole root wherever you started. The root is the nearest directory that configures Ropes, or the repository root when none does.

A path that does not exist, or that sits outside the root, ends the run with exit code 2. Ropes does not skip it quietly.

A [complete TypeScript project](typescript-standard.md#check-complete-projects) is checked only when you pass no paths and no `--changes`. A partial `explain`, `check` or `fix` leaves the project check out, runs every other check, and says that types were not checked. `rope compare` and `rope policy impact` refuse a partial selection instead, because their answer would be incomplete. In a full run, the compiler can add ignored or generated inputs to its read-only step. Those inputs stay out of other tools' batches unless the other tools already select them independently.

## Which files a directory brings in

When Ropes expands a directory or the workspace, it keeps a file only if all of these hold:

- Git would let you commit it. Tracked files and new untracked files count. Files that an ignore rule covers do not, and neither does a tracked file you have deleted. An untracked `node_modules` folder is left out even when no ignore rule covers it, since it holds installed packages. Files in one that you have committed are kept.
- The config includes it and does not exclude it.
- It is inside the root. A symlink that leads out of the root is not followed.

When git cannot answer, for example in a jj workspace with no git directory, Ropes walks the tree itself. It then skips `.git`, `.jj` and `node_modules`, and ignore rules do not apply.

## Which files the config includes

A config that states no `include` covers Markdown and TOML, and each kind of file a check that is switched on reads. Switching on `[lint]` brings in TypeScript and JavaScript. Switching on `[format]` brings in every kind the formatter reads. An override that switches a check on for some paths brings its files in there only. The editor's text check accepts any file, so it brings none in.

A stated `include` is exact. Switching a check on then adds no file, and `include` has to name what the check reads.

`exclude` applies either way.

A stated `include` is exact, so it can leave a check with nothing to read. When the config switches a check on and `include` or `exclude` leaves out every file of its kind, a whole-repository `rope check` says so in a `Note:` line and still exits as it would have. `rope doctor` lists the same checks under `Checks with no files`.

## A file you name is always shown

A file you pass by name stays in the plan even when an ignore rule or the config leaves it out. Nothing runs on a file the config leaves out, and `rope explain` says which setting decided that:

```text
vendor/c.md
  left out: excluded (ropes.toml: exclude)
```

## Generated files

Ropes leaves out a file that git marks as generated. The mark is the `linguist-generated` attribute in a `.gitattributes` file, the same one GitHub reads to collapse a file in a diff:

```text
plugins/** linguist-generated
.agents/skills/** linguist-generated
```

Nothing runs on such a file, since the fix belongs in its source and not in the output. A file you name is still shown, with the reason:

```text
plugins/trails/skills/trails/SKILL.md
  left out: generated (.gitattributes: linguist-generated)
```

To check a generated file anyway, take the mark off it with a later line such as `plugins/keep.md -linguist-generated`. A file Ropes keeps, such as a generated config under `.ropes/generated/`, is always checked. When git cannot answer, as in a workspace with no git directory, no file counts as generated. Git answers only for its own repository: a workspace nested inside some other checkout does not take that checkout's marks. A migration comparison reads the marks from each commit it compares, never from the working tree. A file in the accepted scope that a commit marks as generated, and that Ropes therefore leaves out, stops the comparison, because leaving it out would clear accepted debt without fixing it.

## A tool's own ignore settings

A linter or formatter can be told to pass over files in its own config or ignore file, such as a formatter ignore file or the linter's `ignorePatterns`. Ropes honours that. Before `explain`, `check`, `fix` or `compare` settles its plan, it names the planned files to each tool that can list what it would take, and plans no step of that tool for a file the tool leaves out. The file's other checks still run, and the fallback text check does not take the formatter's place. `rope explain` names the check and the tool:

```text
skills/a.ts
  bun-fmt not run: bun leaves this file out by its own ignore settings or config
```

The tool gives the answer, so Ropes cannot name the line that decided it. Ask the tool, for example with `bun fmt --list-files skills/a.ts`. To answer, a tool loads its own config, as it does when it checks. `doctor`, `init`, `preset` and a migration comparison, which reads a revision someone else may have written, do not ask. Only a plain file on disk is asked about, including a file Ropes keeps that git ignores. A symbolic link is not asked about, so its steps stay planned. A tool that is missing, outside its version range, or unable to list files decides nothing: its steps stay planned and report the problem when they run. The Markdown and TOML tools cannot list files yet, so their own ignore settings are not read this way.

## When nothing is selected

A selection that ends up with no files is clean and exits 0. The output says that nothing ran.

## Staged files

`rope check --changes=staged` selects paths from the index and reads working files. Add `--require-staged` to stop with exit 2 when a staged file is missing, unsupported or differs from its staged blob. A staged deletion has no content to check. The same guard works with `explain` and `fix`, including individual files as in `rope fix --require-staged -- notes.md`. Each named file must have a staged change.

This preflight compares literal bytes, so a Git filter that changes line endings can cause a refusal. It checks selected regular files before planning. Other inputs such as tool configs and imported modules still come from the working tree. Avoid concurrent edits during the hook. Ropes leaves the index alone. This repository's pre-commit hook checks the files Lefthook presents without fixing or restaging them.
