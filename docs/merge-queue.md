# Merge queue operations

Ropes uses GitHub's squash merge queue for pull requests targeting `main`. Before entering the queue, a pull request must pass its current checks and have its review findings resolved. The queue builds the proposed change together with the current target branch, then requests CI on that merge-group commit.

The required GitHub Actions `check` job runs the workflow gate, terminology guard, repository checks and tests, packed core/CLI checks, packed Rigging checks, workspace CLI smoke, and pinned-tool resolution. The job runs for both pull requests and `merge_group` events. A passing check on the pull request does not replace the check on its queued commit.

## Land a pull request

1. Check that the reviewed head is still current, required checks pass, and review threads are resolved.
2. Add the pull request to the merge queue through GitHub or the repository's queue-aware landing tool.
3. Find its Actions run with event `merge_group`. Record the merge-group SHA and verify that the required `check` belongs to GitHub Actions and to that SHA.
4. Wait for GitHub to complete the squash merge. Verify the resulting commit on `main` and its post-merge CI.

These read-only commands show the queue runs and the rules GitHub currently applies to `main`.

```sh
gh run list --repo outfitter-dev/ropes --event merge_group
gh api repos/outfitter-dev/ropes/rules/branches/main
```

CI checks packages on the queued commit without retaining a release candidate from that temporary revision. Candidate archives are retained by ordinary CI on pull requests and `main`. The manual npm prepare and publication workflow keeps its own approval and archive-verification process. [Package verification](packaging.md)

## Recover a stopped entry

A failed, cancelled, or missing required check leaves the entry ineligible to land. Inspect the `merge_group` run and the queue entry before retrying. A conflict or a failed required check can remove the pull request from the queue. Fix source failures on its branch, recheck the new head, and requeue it after review. For a transient runner failure, confirm the source is unchanged and requeue the pull request. GitHub creates a new merge-group commit and requests a new check.

Do not infer successful landing from a green pull request badge or an accepted enqueue request. The merge commit and its main-branch checks are the completion evidence.

## Inspect or roll back the rule

The effective settings live in the [main branch rules](https://github.com/outfitter-dev/ropes/rules?ref=refs%2Fheads%2Fmain). The [ROPE-135 rollout record](https://linear.app/outfitter/issue/ROPE-135) retains the prior settings, active ruleset, required app identity, cancelled-run proof and successful queued landing.

If the queue cannot produce its required check, stop adding entries and preserve the failing run and SHA. A repository administrator can restore the recorded prior ruleset state after approval. Re-read the effective branch rules after that change. Any temporary direct-merge procedure needs an explicit decision recorded on the issue, with the exact reviewed head and current checks.

[GitHub merge queue behavior](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) · [Troubleshoot required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
