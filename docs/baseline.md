# Hold old findings with a recorded baseline

A rule with 300 old findings cannot be made blocking in one step, and while it stays advisory finding 301 does not block either. A baseline records the findings each file has today. Those stay visible and do not block. A file that gains a finding of the same rule blocks.

The record is `.ropes/baseline.json`, at the repository root. New records use LF. Updating a record that uses CRLF throughout keeps those endings. It is committed, because it decides whether `rope check` passes and has to say the same thing in CI and on every machine.

For Oxlint's `max-lines`, a growing file can keep the same finding count. [Record a per-file line limit](max-lines.md) to block that growth.

## Write the record

```sh
rope rules baseline          # show the record a check of the whole repository supports
rope rules baseline --yes    # write it
```

The command runs the checks `rope check` would run on the whole repository and counts, for each file and rule, the findings policy would block. It takes no paths. Without `--yes` it prints the change as a diff and writes nothing. The record is the only file it writes.

The first run records every such finding. Once a record exists, the command only brings it down:

- A count is lowered to what the file holds now, and removed at zero, when the rule's check ran to completion on that file. Findings that `[rules.enforcement]` holds at advisory still count as held by the file, so a rule waiting on a deadline keeps its record.
- An entry for a file that is no longer in the repository is removed.
- An entry for a file that exists and that this run did not check is kept as it is.
- A file that holds more than its count, or a finding the record does not name, is listed and left out. The command exits 1, as `rope check` would.

`--accept-new` records those too. Use it when a rule is newly turned on, or when new findings were let in on purpose.

If a file has a numeric `max-lines` ceiling, growth past it stays pending even with `--accept-new`. A count cannot raise the limit. If an older record also lists a finding count for that rule on the same file, the plan ignores the count while the ceiling is present. Bring the file within its limit, preview `rope rules baseline` and review the change before writing it with `--yes`. Retire that count before `doctor --fix` removes the ceiling, or the count can start hiding growth again.

The command exits 0 when the record covers every finding it can hold, 1 when findings were left out, and 2 when a step could not run. An incomplete run writes no first record, because that record would miss whatever the step would have found. It may still lower an existing one for the checks that did run. A `syntax` finding or a report Ropes makes itself is never recorded, and neither is a finding in a file whose name the record cannot hold, such as one that starts like a drive letter. The command says how many of those still block.

Ropes refuses to write when `.ropes/baseline.json` is a link or a directory. It also refuses when a [delegate](delegation.md) names the file as its own.

A count follows what the tool reports. When a tool's own config stops applying a rule to a file, for example a local rule whose file pattern was narrowed, the tool reports nothing there and the next write lowers the count. Widening the pattern again brings those findings back as new ones, and `--accept-new` records them. The preview shows every count before it changes.

Ropes can prove that a rule ran on a file only for the rules it ships. For a tool's own rules and a repository's local rules it sees what the tool reported and not why, so the command says how many of the findings it takes out are of that kind (`unconfirmed` in the JSON report). When such a rule was recorded in two or more files and now reports nothing anywhere, the command names the rule (`silent`), because that is what a changed scope looks like. Read both notes before writing with `--yes`.

## What `rope doctor` does

`rope doctor` runs no check for the record. It names recorded files that are no longer in the repository.

`rope doctor --fix` checks the whole repository and brings the record down where Ropes can prove it: it removes the entries of files that are gone, and lowers a count under a rule Ropes ships when the plan shows that rule ran on the file. It never adds a finding and never creates a record. A count under a tool's own rule or a local rule is left as it is, and the command says how many findings are no longer reported there, so that `rope rules baseline` can show that change to a person before it is written. With `--dry-run` the check reads the repaired setup in a temporary copy. The command shows the change and leaves the checkout alone. When the record must not be written, or a step of the check could not run, `rope doctor --fix` says so and exits 2, because the record was not fully looked after.

A file that git tracks but keeps out of the working tree, as a sparse checkout does, is not gone. Both `rope doctor` and `rope rules baseline` leave its entries exactly as recorded, because nothing in that checkout says a finding in it was fixed.

Where something other than a file sits at the record's path, such as a folder or a link that leads nowhere, `rope check` explains why it reads no record and runs without holding any findings. `rope doctor` reports it and exits 2.

## The file

```json
{
  "entries": {
    "docs/guide.md": { "rumdl/MD013": 12 },
    "src/server.ts": { "oxlint/typescript(no-floating-promises)": 4 }
  },
  "version": 0
}
```

Each entry is a path relative to the root, then a rule, then how many findings of that rule the file may hold. The rule is the finding's `source`, a slash, and the finding's `rule`, as `rope check --json` reports them. A count is a whole number of 1 or more.

A shipped rule is named the same way here, with its tool first: `ast-grep/config/tsconfig-extends`. This differs from `[rules.enforcement]`, which takes a shipped rule ID by itself.

### Counts for one TypeScript project

When `[typescript] projects` names several configs, two of them can check the same file and one can report what the other does not. A count then names the project that reports it, in brackets after the rule:

```json
{
  "entries": {
    "shared/model.ts": {
      "bun-check/TS4114 (packages/core/tsconfig.json)": 1
    }
  },
  "version": 1
}
```

Such a count holds the findings of that project only, so fixing one there leaves no room for a new one in another project. A repository with one project keeps plain rules and version 0.

A plain rule still works when there are several projects. It covers all of them together, as it did before counts could name one. `rope rules baseline --yes` splits a plain count between the projects that still report it, once each of them has checked the file and as long as they report no more than the count allows. Otherwise nothing says which findings are new, and the count stays whole. `rope doctor --fix` never splits a count.

A project whose config is renamed or removed no longer reports anything, so `rope rules baseline --yes` takes its counts out, even for files that no project checks any more. Its findings under the new name block until `--accept-new` records them.

Version 1 is written only once a count names a project. Ropes 0.6.0 and earlier stop on it with exit code 2, so update Ropes everywhere the repository is checked before you commit a version 1 record.

## What a run does with it

Ropes counts a file's findings for each rule after `[rules.enforcement]` has set their levels.

- **At or under the count.** Each finding is reported as advisory, with the record as its `enforcement.source`. In text output the finding says `(advisory, recorded)`.
- **Over the count.** Every finding of that rule in that file blocks. The record holds no line numbers, so nothing says which finding is the new one. The output names the file, the rule, the number found and the number recorded.
- **Under the count.** The findings are held, and the run says how many recorded findings are fixed. This blocks nothing.

A rule that `[rules.enforcement]` already holds at advisory is left alone, and its findings keep that setting as their source. A deadline works with a record: before the date the rule is advisory, and from the date it blocks except for what the record holds.

Matching by count has one blind spot. A change that fixes one old finding and adds one new finding of the same rule in the same file leaves the count where it was, and nothing blocks. The number of findings did not grow. When a plain count covers several TypeScript projects, that includes a finding fixed in one project and added in another; a count for each project closes that gap.

A renamed file has no entry under its new name, so its findings block until the record names the new path. `rope rules baseline --yes --accept-new` moves them: the old path's entry is removed and the new path's findings are recorded.

## What cannot be recorded

- A `syntax` finding. The tool could not read the file and checked nothing in it.
- A report Ropes makes itself, under `ropes/` or `shared-fact/`.
- A step that could not run. The run is incomplete and exits 2, as without a record.

A record that names one of the first two is an error. So is a file that is not JSON, a version this Ropes does not know, a count below 1, or a path that leaves the repository. Each stops the run with exit code 2, because a record that cannot be read cannot decide which findings block. That holds for every command that reads the repository's policy, `doctor` included, the same as a Ropes config that cannot be read.

A migration comparison treats the record as part of the approved policy: a commit that adds or changes `.ropes/baseline.json` stops the comparison, as a change to the Ropes config does.

## In `explain` and in JSON

`rope explain` names the record at the top and, under each file, the counts that apply to it. The plan carries `baseline.file` and `baseline.sha256`, the digest of the file's bytes, and each planned path carries its own `baseline` counts. `check` and `fix` run that same plan.

A result from a repository with a record carries `baseline`, with `held`, the number of findings the record kept from blocking, `fixed`, the number of recorded findings a completed check no longer reports, and `over`, one entry for each file and rule above its count. Where the count names a project, `rule` does too. Exit codes are unchanged.

The [baseline proof](../packages/cli/tests/baseline.test.ts) runs these cases with a real engine.
