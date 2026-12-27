---
description: Explain Ropes conventions and everyday choices for file selection, rules, presets, enforcement, baselines, delegation and comparison verdicts. Use for narrow CLI requests to enable one rule pack with rope rules adopt or move preset settings with rope preset adopt, questions about how Ropes works, or choosing a policy mechanism.
metadata:
  skillset.schema: "1"
  version: 0.1.0
name: ropes-fieldguide
---

# Ropes Fieldguide

Explain the requested choice using the repository's effective configuration and the installed CLI's help. Verify command availability before suggesting a command. The adoption commands `compare` and `rules baseline` require a compatible CLI newer than 0.1.0. For setup, follow `ropes-init`. For replacing existing checks, follow `ropes-adopt`. For a repository coverage review, follow `ropes-audit`.

## Read the plan

Use the repository's pinned `rope` executable. Run `rope explain [path...] --json` (or `--changes [base]`) to see the files, checks, delegated ownership and authored settings behind a result. Run `rope check [path...] --json` (or `--summary`, `--rigging`, `--jq <expr>`) to observe that plan; `rope check` persists immutable reports out-of-tree for read-only slicing with `rope inspect`. `explain`, `check`, and `inspect` preserve repository files. `fix` changes selected repository files. `codemod --rule <path-or-name>` previews AST rewrites by default (`--apply` writes, `--audit` exits 1 while matches remain). `doctor --fix` repairs setup under `.ropes/generated/`, projects `[tools.oxlint]`/`[tools.oxfmt]` configs (including `max-lines` ceilings and `.ropes/generated/oxlint-plugin.mjs`), and can lower an existing baseline. Preview a proposed repair before applying it. Use the [command contracts](https://github.com/outfitter-dev/ropes/blob/main/AGENTS.md) and the installed help for the exact version in use.

When a check appears to miss a file, inspect its selection before changing enforcement. An explicit `include` stays exact even when another check is enabled. Without `include`, enabled checks contribute their supported file kinds. Excludes, Git ignores, generated-file attributes and a tool's own ignore settings can remove coverage. A selected file can still have a domain delegated to another tool. A completed empty selection exits 0 and establishes only that empty scope. See [selection](https://github.com/outfitter-dev/ropes/blob/main/docs/selection.md).

## Choose the configuration operation

| Request | Operation and evidence |
| --- | --- |
| Enable a shipped rule pack | Preview `rope rules adopt <pack>`, then apply with `--yes` when authorized. Read `rope rules list` and the resulting plan to verify selection and enablement. |
| Bring a native tool's settings into Ropes configuration | Preview `rope preset adopt <name>`. Apply with `--yes` and inspect the diff. `rope preset eject <name>` moves settings back to its native config. |
| Replace a repository's existing quality checks | Follow `ropes-adopt`, which compares existing coverage and carries the cutover through its runbook. |
| Keep another tool responsible for a domain or path | Declare its scope under `[delegates.<tool>]` and keep invoking that tool in scripts or CI. `explain` records ownership. Ropes supplies no check verdict for delegated scope. |
| Enable dead-code, terminology, Rigging, workflow, CSS, or Skillset checks | Opt in via `[deadcode]`, `[terminology]`, `[rigging]` (with optional `[[rigging.acknowledgments]]` and `escalate_unacknowledged = true`), `[workflows]`, `[css]`, or `[skillset]` in `ropes.toml`. |
| Enforce import boundaries or file-size ceilings | Configure `[tools.oxlint]` native rules, `profiles` (`ts-libraries`, `subprocess-safety`), `ropes/layer-boundaries`, `ropes/no-deep-relative-imports`, or `max-lines` ceilings and run `rope doctor --fix`. |

Read [presets](https://github.com/outfitter-dev/ropes/blob/main/docs/presets.md) and [delegation](https://github.com/outfitter-dev/ropes/blob/main/docs/delegation.md) before suggesting those edits.

## Choose how findings block

Use a baseline when existing findings should remain visible while increases block. For example, a file with twelve MD013 findings can retain a count of twelve while finding thirteen fails the check. Preview `rope rules baseline --json` across the whole repository. Inspect `unconfirmed`, `silent` and `recorded.findings` before applying `--yes`. Raising a record takes an explicit `--accept-new` decision. Count matching allows one old finding to be replaced by a new finding of the same rule in the same file without increasing the count. See [baselines](https://github.com/outfitter-dev/ropes/blob/main/docs/baseline.md).

Use an advisory level when every finding of a rule should remain visible without blocking. A deadline can make that rule blocking from a named UTC date. For example, `"rumdl/MD013" = "2027-02-01"` makes findings advisory until that date. A baseline can then hold the recorded counts after the deadline. Copy an engine rule's source and rule ID from JSON output. Syntax failures and Ropes' own setup reports retain their blocking behavior. See [enforcement](https://github.com/outfitter-dev/ropes/blob/main/docs/enforcement.md).

## Interpret evidence

Read the report's verdict and coverage before its exit code. A comparison may exit 0 for `nothing compared`. A ready verdict covers only the tools actually compared. File coverage, Markdown findings and Markdown rule settings have distinct evidence in the comparison report. A missing engine or unsupported comparison leaves work unverified. Repository code execution requires the runner's explicit per-run `--allow-code` choice. See [comparison](https://github.com/outfitter-dev/ropes/blob/main/docs/compare.md).

For ordinary checks, exit 0 means completed without blocking findings, exit 1 means blocking findings remain, and exit 2 means incomplete or unusable. A baseline or advisory policy can leave visible findings at exit 0. Report the selected scope, observed result and remaining unknowns together. See [outcomes](https://github.com/outfitter-dev/ropes/blob/main/docs/exit-codes.md).

## Verify the answer

Check each suggested command against installed help and each explanation against the effective plan or linked contract. Give the user one concrete example fitting their repository and identify the next skill when they request action. “When should we baseline?” belongs here. “Audit the gaps in this repo's CI” belongs with `ropes-audit`.
