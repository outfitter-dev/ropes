---
name: ropes-adopt
description: Move a repository's existing quality checks onto Ropes, compare coverage, and prepare a verified CI cutover using an adoption runbook. Use when replacing existing lint, format, or policy checks with Ropes.
metadata:
  skillset.schema: "1"
  version: 0.1.0
---

# Ropes Adopt

Adopt Ropes alongside a repository's existing checks, account for their coverage, then prepare the CI cutover. Follow [the minimal runbook](references/minimal-runbook.md) for the first adoption. For setup alone, use `ropes-init`. For enabling one rule pack or moving one preset's settings, use the CLI guidance in `ropes-fieldguide`.

## Establish the run

1. Read repository instructions and identify the target checkout, existing tool commands, branch ownership, and intended delivery endpoint. Preserve unrelated changes. Work on an isolated branch or worktree where the repository supports it.
2. Check the available Ropes executable and record its exact version and installation source. Its help must list `compare` and `rules baseline`. Published `@ropes/cli@0.1.0` lacks these commands. When the available release lacks them, report the compatibility blocker. A source pilot may use an explicitly selected Ropes commit and record that revision. Public-install acceptance still waits for a compatible published CLI.
3. Confirm the runbook. The minimal runbook performs one automatic fix round and baselines eligible remaining findings. When the user requests deeper cleanup, settle its scope before starting additional rounds. The further runbooks are still to be designed.
4. Inventory and initialize through @{{plugin:references/setup.md}}. Keep the old tools and their commands available for comparison. Record every intended check, including checks the comparison cannot cover.

## Keep the adoption evidence

- Capture the original commands and results before changing policy, then the Ropes plan, comparison report, fix diff, baseline preview and post-change results. Keep reports outside the target checkout unless its workflow names a location.
- Treat comparison verdicts as evidence for the compared tools and scope. `ready` and `ready-with-additions` permit further verification. `not-ready` requires closing the named coverage gap and comparing again. `incomplete` or `nothing-compared` requires resolving or documenting the missing comparison before cutover.
- Keep policy choices visible. Ask the owner before dropping a rule, changing enforcement to hide a finding, narrowing selection to avoid a check, or approving repository code for a replaced tool to execute. Existing explicit approval for the same action and scope carries forward.
- A tool without a usable comparison remains an explicit coverage item. Establish its replacement through the repository's real command and supported evidence, or preserve it as a delegate and retain its CI command. A scoped `ready` verdict cannot establish coverage for that item.

## Deliver the result

Use the repository's delivery workflow. Keep each PR focused with one coherent commit, squashing when required. Stack PRs where supported. The initial PR adds Ropes alongside the current tools and commits its setup and baseline. A later PR retires replaced tool configs, packages and commands only after the evidence accounts for their coverage. Cross-link the PRs and issues.

Report the commands and revisions checked, compared and unconfirmed coverage, baseline totals, policy decisions, and the first remaining blocker. Verify the repository's existing gates and proposed Ropes CI command before claiming cutover readiness. Publication, release, and changes outside the requested repository require their applicable authority.
