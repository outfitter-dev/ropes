---
description: Initialize Ropes for a repository that needs its initial Ropes configuration, then verify the first plan and check. Use for a fresh repository or adding Ropes alongside existing checks. Use ropes-fieldguide for changing a rule pack or preset in an already configured repository, and ropes-adopt for replacing existing checks.
metadata:
  skillset.schema: "1"
  version: 0.1.0
name: ropes-init
---

# Ropes Init

Set up Ropes for the repository’s intended files and checks. A repository may already have native tool configs and CI. Take the requested scope from the user and the repository’s instructions. A request to replace existing checks goes through `ropes-adopt`.

A request to enable a rule pack or move preset settings in an already configured repository goes to `ropes-fieldguide` for the native CLI procedure.

## Establish the setup

Read @{{plugin:references/setup.md}}. Establish the target checkout, current changes, package manager, Ropes executable and required engines before applying configuration. Use the existing repository branch and delivery workflow.

An existing config alone does not require a migration. When the user asks to add Ropes alongside CI, initialize it within that scope. If the goal is unclear and choosing setup or migration changes the work, ask which outcome they want.

## Initialize and inspect

Follow the setup procedure through preview, application and verification. Use the same executable and repository root throughout. Review each proposed config change, including any settings carried from an existing tool. Explain findings that prevent setup before repeating an applying command.

Adoption may call this procedure for setup and then resume its own runbook. In that case, return the resulting config, selected checks, unresolved setup findings and command evidence to the adoption caller.

## Report the first run

Report the executable version or source revision, changed files, engine versions, selected file kinds, setup status and first check result. A clean initialization establishes that setup could be written. Coverage and engine availability require the explanation and doctor evidence described in the procedure.

Use `ropes-fieldguide` for policy choices and native commands, `ropes-audit` for a broader review of established coverage, and `ropes-adopt` when the next goal is parity and CI cutover.
