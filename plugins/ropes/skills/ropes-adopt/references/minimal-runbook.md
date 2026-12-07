# Minimal adoption runbook

Use with [ropes-adopt](../SKILL.md). In examples, `rope` means the exact executable selected for this run. When using a source checkout, invoke that checkout's CLI while keeping the target repository as the working directory. Record the Ropes source revision. Capture stdout, stderr and exit status for each command. Read the JSON report even when the exit status is nonzero.

## Survey and setup

1. Run the repository's existing quality commands and capture their selected scope and result. Read scripts, hooks, CI, nested package configs and delegated checks. Use the shared setup procedure referenced by `ropes-adopt` for the full config survey, runtime and tool selection, `init` preview/apply and `doctor` recovery.
2. Keep the repository's package manager. The npm CLI needs Bun even in a repository managed with npm, pnpm or Yarn. Arrange that runtime through the repository's supported tooling. Select the standalone executable when it is supported and appropriate for the host.
3. Inspect the preview's proposed policy. `init` enables the Markdown preset and TOML check by default. It proposes TypeScript-related checks where supported configs are present. It adopts no rule packs. Compare the proposed settings with the user's requested scope before applying.
4. Read `rope rules list --json` and `doctor.notAdopted`. Preview a requested pack with `rope rules adopt <pack> --json` and apply with `--yes` only within the selected policy scope. Record added checks as additions to the previous setup.
5. Require a usable setup before running fixes. For `rope doctor --json`, exit 1 requires reading the setup findings. Preview recoverable managed-file repairs with `rope doctor --fix --dry-run --json`, review the diff, then apply `rope doctor --fix --json` where authorized. Settings conflicts and authored config decisions require an explicit resolution. Exit 2 requires recovering the missing tool or unreadable input and rerunning doctor. A clean init preview alone does not prove tools are installed.

## Compare and close gaps

```bash
rope explain --json
rope compare --json
rope check --json
```

Run from the repository root without paths so the evidence covers the whole intended workspace. Read each selected check in the plan and identify enabled checks that receive no files. Investigate missing scope against the original commands.

- `ready` or `ready-with-additions` allows proceeding for the tools covered by the report. Record additions and any checks outside that report.
- `not-ready` pauses progression to fixes and cutover. Read file reasons and unmatched findings, resolve the coverage gap, and run comparison again. A deliberate delegation still needs evidence and its retained command.
- `incomplete` pauses progression. Resolve the named missing engine, unsupported input or permission, then rerun. A check that never ran has no passing result.
- `nothing-compared` provides no readiness evidence. Establish why no supported tool was compared and obtain the missing coverage through existing commands before continuing.

A replaced tool may require executing a repository config or extension. Inspect the named code and request the owner's per-run permission unless already granted. Then name only approved kinds, for example `rope compare --allow-code config --json` or `rope compare --allow-code config extensions --json`. Put path arguments after `--` when combining them with this flag. Record the report's allowed code and what ran.

For tools absent from the comparison, retain their CI commands until equivalent coverage is established. Markdown rule-option differences and nested configurations may require manual reconciliation. Describe the unresolved behavior and the decision needed.

## One automatic fix round

```bash
rope fix --dry-run --json
rope fix --json
```

Review the preview before applying and inspect the actual diff afterward. If setup blocks fixing, return to doctor. If a fix run is incomplete, recover the failed step before judging the remaining findings. Run the original quality gates and `rope check --json` after the fix. Revert or correct a fix that changes behavior outside the requested repair. The minimal runbook includes one automatic fix pass. Further cleanup requires the selected broader scope.

## Preview and write the baseline

```bash
rope rules baseline --json
```

Read `incomplete`, `pending`, `notes`, `diff`, `unconfirmed`, `silent` and `recorded.findings`. `unconfirmed` counts removals under rules whose execution Ropes cannot prove. `silent` names rules previously recorded in several files that now report nothing. Inspect changes in rule configuration and file selection before treating either as repaired debt.

Exit 0 says the proposed record holds every eligible finding. Exit 1 leaves findings that still block. Exit 2 means incomplete inspection. A first record cannot be written from an incomplete run. Syntax findings and Ropes-owned `ropes/` or `shared-fact/` findings cannot be recorded. Resolve those findings before claiming a usable gate.

Review the record as a policy change. With approval for the baseline scope, apply the preview.

```bash
rope rules baseline --yes --json
rope check --json
```

A later run lowers existing counts by default. Raising them takes `--accept-new`, a fresh preview and approval for the added debt. An empty record may be a valid result. Report `recorded.findings` and the check's remaining blockers independently.

## Prove and stage the cutover

1. Run `rope doctor --json`, `rope compare --json`, the proposed Ropes CI command and the repository's existing gates. Retain each command's exit status and coverage limitations. Strict CI needs its exact engine pins.
2. Identify how CI obtains Bun or the standalone CLI and every required engine at reproducible versions. Follow the repository's tool manager. When no installation convention exists, present the concrete choices to its owner before changing CI. A successful local engine invocation establishes local coverage only.
3. Keep setup and automatic fixes in focused PRs. The first adoption PR retains the old checks. Prepare a later stacked PR for CI replacement and removal of old config and dependencies, after the comparison and independently checked coverage support it.
4. Re-run affected gates on that later PR. Report what is added, replaced, delegated and unconfirmed, with the exact CLI version or source revision. A source pilot cannot complete public-install verification for a CLI release that is still unavailable.
