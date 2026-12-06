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

## Which files a directory brings in

When Ropes expands a directory or the workspace, it keeps a file only if all of these hold:

- Git would let you commit it. Tracked files and new untracked files count. Files that an ignore rule covers do not, and neither does a tracked file you have deleted.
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
  left out: excluded (rope.toml: exclude)
```

## When nothing is selected

A selection that ends up with no files is clean and exits 0. The output says that nothing ran.
