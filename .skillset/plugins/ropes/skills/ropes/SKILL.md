---
description: Choose the Ropes workflow for an ambiguous request such as “help me get Ropes going here.” Route setup, replacement of existing checks, everyday guidance, coverage audits and custom-rule inspection to their owning skills.
metadata:
  skillset.schema: "1"
  version: 0.1.0
name: ropes
---

# Ropes

Choose the skill that fits the requested outcome. Read the request and enough repository context to establish whether Ropes is configured, which checks already exist and what the user wants to change. Route a clear request directly.

## Choose the workflow

| Desired outcome | Skill |
| --- | --- |
| Initialize a fresh repository, or add Ropes alongside existing checks | `ropes-init` |
| Preserve existing check coverage while moving a repository’s workflow onto Ropes | `ropes-adopt` |
| Understand commands, policy choices, baselines, presets or everyday conventions | `ropes-fieldguide` |
| Inspect what an established repository checks and identify coverage gaps | `ropes-audit` |
| Inspect custom rule declarations, example coverage or declared diagnostics with Rigging | `ropes-rigging` |

An existing linter config provides context. The user’s intended outcome determines whether setup or adoption applies. When “get Ropes going” leaves that choice open, ask whether they want setup alongside current CI or a comparison-backed replacement of existing checks.

A request to adopt a rule pack or move a preset’s settings is a native CLI task. Route to the fieldguide’s `rope rules adopt` or `rope preset adopt` guidance. Keep it at the requested scope.

## Hand over context

Read the chosen skill and pass it the goal, target checkout, relevant existing configuration, known executable version, and any authority or limits from the request. The receiving skill owns the procedure and its verification. For a question or audit request, keep discovery read-only. A report may identify work for a later request.

If several outcomes are requested, sequence their owning skills around the stated goal. Setup can feed adoption, audit can identify a focused Rigging inspection, and guidance can answer a policy question at any stage. Reference their procedures at the point they are needed.
