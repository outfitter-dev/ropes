# Rigging

**The goal of using Rigging is to need it less.** Use it to find out what a repository’s checks actually protect. Once you can demonstrate a gap, put the repair where contributors will encounter it during ordinary development. That can mean adding a rule case, fixing a test’s expected value, or keeping a test that protects a public contract.

## Check and review

The proposed standalone commands answer two different questions. The examples below use the interfaces available today.

- **`rigging check` would ask whether the repository still meets its stated requirements.** For example, does a custom lint rule declare both a valid case and an invalid case? Report the rule, the missing case, and the scope inspected. The repository’s rule test runner executes those cases to show that valid input passes and invalid input produces the intended diagnostic. Today, use `rope check --rigging` to apply the repository’s enforcement policy.
- **`rigging review` would ask what could break while the checks still pass.** For example, if a test derives its expected value from production code, change that value and see whether the test catches a broken promise. If the promise is that two values agree, the shared value may be deliberate. Today, use `rigging . --audit-brief-md` for investigation leads. A lead alone cannot establish a coverage gap.

Before retiring an assertion in favor of lint, run both checks on the same files and contrasting fixtures. Include inputs where their file selection or parsing could differ, such as ignored files or a file containing a NUL byte. Keep any assertion that still catches a distinct failure. Once the rule and its cases cover the convention, the next violation should surface in ordinary lint.

## Enable Rigging in Ropes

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
