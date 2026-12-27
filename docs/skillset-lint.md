# Skillset lint

A repository that writes its skills and plugins with [Skillset](https://github.com/outfitter-dev/skillset) can run Skillset's own lint as part of `rope check`:

```toml
[skillset]
enabled = true
```

It is off unless a repository asks for it. Ropes starts `skillset check --only lint --json` once for the workspace and shows what it finds. Skillset decides which rules run, how severe each one is and what it covers. Set those in `skillset.lint.yaml`, not in `ropes.toml`.

## What it needs

- `skillset.yaml` at the Ropes root. A workspace anywhere else is not found, and a manifest that links to a file outside the repository stops the run. A link to a file inside it works, but `--changes` does not connect an edit of that file to Skillset, so a full run is what finds the problem.
- Skillset 0.35.0-next.3 or later, below 1.0. Earlier versions have no lint, and a prerelease of a later version is not accepted. Ropes uses the one the repository installs, then the one on `PATH`.

A missing tool, an older version, a missing lint package, a crash or output that Ropes cannot read makes the run incomplete, never passed. So does a report whose status, counts, coverage and exit code disagree. Ropes never starts lint a second time to get another answer.

## How findings are shown

- The rule is Skillset's rule ID, such as `skill/description-budget`. A diagnostic that no rule covers keeps its own code.
- A Skillset warning is advisory, so it is shown and does not block. An error blocks. `[rules.enforcement]` can change either, with `"skillset/<rule>"` for one rule or `"skillset/*"` for all of them.
- A finding that names no file is shown on `skillset.yaml`.
- Ropes groups findings by file. Within a file they keep Skillset's order.

## The whole workspace, or nothing

A shared partial or a policy can change what lint finds in a skill that did not change. With `--changes`, any changed or deleted file therefore has the whole workspace checked, and Ropes does not pass a base revision to Skillset. While the check is enabled there is always a step for it, even if `skillset.yaml` is missing, and that step is then incomplete.

A check that names some paths starts lint only when one of them is `.skillset/**` or a `skillset.*` file. When lint also finds something in a file that was not selected, the run is incomplete and names that file, because leaving it out would look like a pass. Check the whole workspace, or add the file to the selection. A finding on any other kind of file, such as a generated one, stays incomplete until Skillset no longer reports it. A stated `include` has to name `.skillset/**` and `skillset.*` for the same reason.

For the same reason, two settings are configuration errors while the check is enabled:

- A `[delegates.<tool>]` table that hands over `.skillset/**` or a `skillset.*` file in the `skillset` domain. Leaving out `domains` hands over every domain, so set `domains` to the work the other tool does. See [delegation](delegation.md).
- An `exclude` that leaves out `skillset.yaml`.

A repository that already runs `skillset check` in a script or in CI can keep doing so. Turning this on does not change those scripts or the version they pin.
