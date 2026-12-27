---
description: Audit an established repository's effective Ropes coverage against its intended checks and CI. Use when asked what the repository actually checks, what its baseline permits, or where quality coverage has gaps.
metadata:
  skillset.schema: "1"
  version: 0.1.0
name: ropes-audit
---

# Ropes Audit

Read and report repository quality coverage. Use `ropes-init` for setup and `ropes-adopt` for replacing existing checks. Use `ropes-rigging` for focused inspection of custom rule definitions and examples.

## Establish intent and scope

1. Identify the repository root, revision, requested scope and existing edits. Read applicable repository instructions, quality documentation, package scripts, hooks and CI workflows. Cite the files that establish intended checks. Mark inferred or unavailable intent explicitly.
2. Identify the pinned Ropes version and executable. Inspect its help before selecting commands. `compare` and `rules baseline` require a compatible CLI newer than 0.1.0. Record missing capabilities as coverage gaps.
3. Read `ropes.toml`, native tool configs, generated config connections under `.ropes/generated/`, `.gitattributes`, ignore files, declared delegates and `.ropes/baseline.json` when present. Inspect path overrides, `[deadcode]`, `[terminology]`, `[rigging]`, `[workflows]`, `[css]`, `[skillset]`, `[tools.oxlint]`/`[tools.oxfmt]`, and explicit include/exclude settings. A delegate's stated ownership requires an actual invocation in scripts, hooks or CI to establish execution.

## Observe effective coverage

Use the pinned executable. Store reports outside the target checkout and verify target file state before and after the audit. Collect the whole-repository plan with `rope explain --json` and setup inspection with `rope doctor --json`. Run `rope check --json` (or `rope check --summary --json` and `rope check --changes [base]`) when the task includes current execution evidence and the repository's configured engines are available. Saved run reports live strictly out-of-tree and can be sliced read-only with `rope inspect latest --file/--rule/--adapter/--plan` or built-in `--jq <expr>`. Record command, revision, selected scope and exit code with each observation. Run a read-only `rope compare --json` when the task needs supported tool comparison (including `tsc` vs `bun-check` or `markdownlint` vs `rumdl`). Request the person's explicit per-run choice before adding `--allow-code` to execute repository code.

Trace each intended check from its CI or hook invocation to the effective plan. Report checks switched on with zero selected files, explicit selections that miss intended files, generated files and ignores, and required tools that were unavailable or outside their supported range. Inspect selected sample paths with `rope explain <path> --json` when the whole-repository plan leaves the decision unclear. Consult [selection](https://github.com/outfitter-dev/ropes/blob/main/docs/selection.md) for file ownership and omission rules.

For each delegate, record its domains, paths and protected configuration. Find the corresponding script or CI execution and preserve its independent outcome. Ropes reports delegated ownership without giving that scope a check verdict. See [delegation](https://github.com/outfitter-dev/ropes/blob/main/docs/delegation.md).

Read baseline counts by file and rule. A rule followed by a project in brackets holds that TypeScript project only; a plain rule covers every project together. Explain what they permit and whether available results show held, fixed or over-count findings. If a baseline preview is needed, use `rope rules baseline --json` without `--yes`, inspect `unconfirmed`, `silent` and `recorded.findings`, and retain uncertainty about rules whose effective scope is unknown. Count matching permits replacing an old finding with a new one of the same rule in the same file at the same count. See [baselines](https://github.com/outfitter-dev/ropes/blob/main/docs/baseline.md).

## Report findings

For each gap, include the intended check, observed coverage, evidence location, consequence and a specific follow-up. Distinguish expected delegation from a missing invocation. State when intended coverage is unknown. Read comparison verdicts and scope alongside exit codes, including `nothing compared` at exit 0. An incomplete engine run establishes a gap in execution evidence even when other checks pass.

End with the last proven coverage and the first unverified scope. Keep repair proposals reviewable and route implementation through the owning workflow when requested. This audit preserves the target checkout throughout.

## Verify the audit

Ground each coverage claim in the effective plan and the CI or hook invocation. Verify that every stated gap has a supporting command result or authored setting. Verify file-state snapshots before and after. “What does this repo actually check?” belongs here. “Initialize Ropes alongside our CI” belongs with `ropes-init`.
