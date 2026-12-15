# Skillset 0.31.0 Windows path patch

Ropes patches the exact `@skillset/cli@0.31.0` pin so generated skill paths and source provenance hashes use logical `/` separators on Windows. Skillset otherwise compares native rendered names such as `plugins\ropes\skills\ropes\SKILL.md` with canonical on-disk names such as `plugins/ropes/skills/ropes/SKILL.md`, and hashes identical source trees differently across hosts. The patch converts only native separators with `split(sep).join("/")`, preserving literal backslashes in POSIX filenames and existing POSIX behavior.

The patch was generated with Bun 1.4.4's supported `bun patch --commit` workflow from an offline, copyfile-backed temporary cache. `scripts/check-skills.test.ts` verifies the committed source, generated output and locks without rewriting its fixture, including source/output/lock drift and the platform's real permission behavior.

Upstream tracking: [SET-999](https://linear.app/outfitter/issue/SET-999). Remove this patch and the exact `patchedDependencies` entry once a pinned Skillset release contains the same canonical rendered-path and provenance-hash corrections and the regression suite passes against it.
