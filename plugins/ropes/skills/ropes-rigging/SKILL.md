---
description: Inspect repository custom rules, example declarations, diagnostic message IDs and suppression reasons with Rigging. Use when asked whether rules have examples and declared diagnostics, or to interpret a Rigging report.
metadata:
  skillset.schema: "1"
  version: 0.1.0
name: ropes-rigging
---

# Ropes Rigging

Inspect rule declarations and their supporting evidence with the standalone `rigging` executable. Use `ropes-audit` for whole-repository Ropes and CI coverage. Use `ropes-fieldguide` for policy choices. Read the [Rigging contract](https://github.com/outfitter-dev/ropes/blob/main/packages/rigging/README.md) when interpreting supported discovery shapes.

## Establish the target

1. Identify the repository root and requested rule scope. Record its revision and existing edits. Locate a pinned Rigging executable and its package version in the dependency manifest and lockfile. Rigging requires Bun 1.4.4 or newer. When inspection is unavailable, report the missing runtime or package and the repository's normal installation path.
2. Prefer the installed `./node_modules/.bin/rigging`. From a Ropes source checkout, `bun run rigging /absolute/target --json` uses that checkout's revision. Record which executable and revision supplied the report.
3. Run `rigging /absolute/target --json` (or `--audit-brief` / `--audit-brief-md` for PR-ready review summaries) and capture stdout, stderr and the exit code outside the target checkout. Within a Ropes-configured repository, Rigging also runs over plan-selected files through `[rigging] enabled = true` in `ropes.toml` or `rope check --rigging`, supporting `clustering_threshold`, reviewed `[[rigging.acknowledgments]]`, `rigging/stale-acknowledgment`, and opt-in `escalate_unacknowledged = true`. Snapshot files or inspect Git status before and after to verify the target stayed unchanged. The inspector reads target configuration as data.

## Interpret the report

- Report `coverage.filesRead`, inspected rules and JavaScript registrations, skipped paths, limitations and errors. An empty inspection with exit 0 establishes its zero inspected scope. A repository with zero supported JavaScript registrations still has unknown plugin coverage.
- For each finding, retain the rule, file, line, column and suggested next action. Group repeated findings only when their evidence and remedy match.
- Exit 0 means no findings in the inspected scope. Exit 1 means findings. Exit 2 means inspection was incomplete. A missing declared rule directory and an empty existing directory have different outcomes. Preserve that distinction.
- Ast-grep inspection recognizes configured YAML rule directories, messages and valid/invalid example declarations. Oxlint discovery recognizes supported literal registrations, local plugin configuration, RuleTester cases and documented consumer harness shapes. Dynamic factories, inherited enablement and unsupported configurations remain explicit unknowns.
- A literal `messageId` can be checked against a discovered rule's `meta.messages`. A declared valid or invalid case establishes that declaration. Record runtime behavior only after the repository's own harness has run and produced its expected diagnostic evidence.
- Native suppression inspection covers supported TypeScript, JavaScript and CommonMark directives. Preserve each reported reason and source location when discussing corrections.

## Return a bounded result

Lead with the inspected scope and its outcome. List actionable findings with source evidence, followed by coverage gaps that affect the user's question. Identify the repository command that would exercise the relevant rules. When the user wants fixes, use the owning repository's change workflow and re-run both Rigging and that harness after changes.

Verify that the answer preserves the report's actual inspected scope, findings and incomplete evidence. Confirm that target file-state snapshots match before and after inspection. A request such as “do our custom rules have examples and declared diagnostic IDs?” belongs here. A request to review CI's overall coverage belongs with `ropes-audit`.
