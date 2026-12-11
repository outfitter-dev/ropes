# Merge queue operations

Ropes uses GitHub's singleton squash merge queue (`Ropes main merge queue`, ruleset `28791349`) for pull requests targeting `main`. Before entering the queue, a pull request must pass its current checks and have its review findings resolved. The queue builds the proposed change together with the current target branch, then triggers Buildkite and `Forge gate` on that merge-group commit.

Same-repository pull requests and `merge_group` candidates run on Buildkite's [`ropes-check`](https://buildkite.com/outfitter/ropes-check) pipeline (`linux-medium`). Its three settings-defined steps run without repository secrets: `ropes-core` (`bun run check` — workflow gate, Skillset freshness check, `rope check`, and tests — plus `bun run rope --version` and pinned external tools), `ropes-qualification` (`bun run test:qualification`), and `ropes-packed` (`bun run check:packed` and `bun run check:packed:rigging`). Buildkite posts the `buildkite/ropes-check` commit status as `buildkite[bot]`, and the **Outfitter Forge** App (`6101844`, `forge.outfitter.dev`) judges that status alongside pull request draft state, the `forge:hold` label, unresolved review threads, and `CHANGES_REQUESTED` review decisions to post the required `Forge gate` check run. A passing check on the pull request does not replace the check on its queued commit.

[GitHub Actions CI](../.github/workflows/ci.yml) runs the `core`, `qualification`, and `packed` jobs for fork pull requests only (`github.event.pull_request.head.repo.full_name != github.repository`), because Buildkite does not build forks.

## Land a pull request

1. Check that the reviewed head is still current, `buildkite/ropes-check` and `Forge gate` pass, no `forge:hold` label or `CHANGES_REQUESTED` review remains, and all review threads are resolved.
2. Add the pull request to the merge queue through GitHub or the repository's queue-aware landing tool.
3. Find the merge-group SHA's Buildkite `ropes-check` build and verify that both `buildkite/ropes-check` (`buildkite[bot]`) and the required `Forge gate` check (`6101844`, `outfitter-forge[bot]`) passed on that exact SHA.
4. Wait for GitHub to complete the squash merge. Verify the resulting commit on `main`.

These read-only commands show the pull request checks, queued commit checks/statuses, and the rules GitHub currently applies to `main`.

```sh
gh pr checks <pr> --repo outfitter-dev/ropes
gh api repos/outfitter-dev/ropes/commits/<merge-group-sha>/check-runs
gh api repos/outfitter-dev/ropes/commits/<merge-group-sha>/statuses
gh api repos/outfitter-dev/ropes/rules/branches/main
gh api repos/outfitter-dev/ropes/rulesets/28791349
```

CI checks packages on the queued commit without retaining a release candidate from that temporary revision. Retained candidate archives for npm (`core.tgz` and `cli.tgz`) and standalone binaries are produced on `main` by the manual [npm release](../.github/workflows/npm-release.yml) (`prepare`) and [standalone candidate](../.github/workflows/standalone-candidate.yml) workflows; fork pull requests retain `rigging-npm-candidate-*` artifacts in [GitHub Actions CI](../.github/workflows/ci.yml). The manual npm prepare and publication workflow keeps its own approval and archive-verification process. [Package verification](packaging.md)

## Recover a stopped entry

A failed, cancelled, or missing required check leaves the entry ineligible to land. Inspect the `ropes-check` Buildkite build and `Forge gate` check run on the merge-group SHA and the queue entry before retrying. A conflict or a failed required check can remove the pull request from the queue. Fix source failures on its branch, recheck the new head, and requeue it after review. For a transient runner failure, confirm the source is unchanged and requeue the pull request. GitHub creates a new merge-group commit and requests a new check.

Do not infer successful landing from a green pull request badge or an accepted enqueue request. The merge commit and its `main` verification are the completion evidence.

## Inspect or roll back the rule

The effective settings live in the [main branch rules](https://github.com/outfitter-dev/ropes/rules?ref=refs%2Fheads%2Fmain) (`Ropes main merge queue`, ruleset `28791349`). The [ROPE-135 rollout record](https://linear.app/outfitter/issue/ROPE-135) retains the prior settings, initial queue activation, and cancelled-run proof, and [PR #199](https://github.com/outfitter-dev/ropes/pull/199) (`64db9dfc`) records the cutover to Buildkite `ropes-check` and `Forge gate`.

If the queue cannot produce its required check, stop adding entries and preserve the failing build, check run, and SHA. A repository administrator can restore the recorded prior ruleset state after approval. Re-read the effective branch rules after that change. Any temporary direct-merge procedure needs an explicit decision recorded on the issue, with the exact reviewed head and current checks.

[GitHub merge queue behavior](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) · [Troubleshoot required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
