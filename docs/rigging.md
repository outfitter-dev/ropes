# Rigging check-placement integration

Ropes integrates `@ropes/rigging` as a one-way workspace-scoped core adapter over plan-selected files. Enable it in `ropes.toml` with `[rigging] enabled = true` or for one run with `rope check --rigging`.

## Checks and enforcement

- **Blocking by default:** Unexplained suppressions (`rigging/suppression-reason`), missing rule cases or messages, and stale acknowledgments (`rigging/stale-acknowledgment`).
- **Advisory by default:** Source-text convention tests (`rigging/source-text-test`) and recurring suppression-reason clusters (`rigging/recurring-suppression-reason`). Raw `[rules.enforcement]` cannot force these rules blocking blindly.

## Reviewed acknowledgments and opt-in escalation

Repositories with legitimate source-text contract tests (such as shipped-stylesheet token tests) or reviewed suppression clusters can opt into enforceable teeth through the acknowledgment contract:

```toml
[rigging]
enabled = true
clustering_threshold = 3
escalate_unacknowledged = true

[[rigging.acknowledgments]]
rule = "source-text-test"
path = "test/ui-tone.test.ts"
rationale = "Verifies public shipped stylesheet CSS custom properties."
```

- Acknowledged findings are suppressed cleanly.
- Stale entries that no longer match a finding report `rigging/stale-acknowledgment` (blocking), so waivers retire as migrations land.
- When `escalate_unacknowledged = true`, any unacknowledged `source-text-test` or `recurring-suppression-reason` finding blocks with exit code 1.

## Audit briefs for PR review

Run the standalone CLI to generate a Tier 3 JSON or PR-ready Markdown audit brief:

```bash
rigging . --audit-brief
rigging . --audit-brief-md
```
