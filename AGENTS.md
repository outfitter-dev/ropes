# Ropes

This repository owns the Ropes quality engine and CLI, including contracts, policy, runner, adapters, shared presets, rules, schemas, standalone build, tests, and quality setup.

- `@ropes/core` is the package under `packages/core/`. It exposes typed quality operations and versioned contract parsers. This directory also owns the setup implementation.
- `@ropes/cli` is the package under `packages/cli/`, with the `rope` executable. Its commands call typed operations through public core imports. Use `bun run rope` from this checkout.
- The separate [`outfitter` application](https://github.com/outfitter-dev/outfitter) will consume the public core API. Application initialization, cross-tool configuration migration, and the unscoped `outfitter` npm cutover belong to that repository. New consumer examples use the `outfitter` executable.

The previous framework lives in [`outfitter-legacy`](https://github.com/outfitter-dev/outfitter-legacy).

Read README.md, the [design tenets](docs/tenets.md), the [product direction](https://linear.app/outfitter/document/ropes-product-direction-cli-design-and-repository-architecture-def8de43517b), the [execution plan](https://linear.app/outfitter/document/ropes-execution-plan-cutover-pilot-and-rollout-37f1f91fa166), and the [specification and decision register](https://linear.app/outfitter/document/fit-product-specification-and-decision-register-232485133059) before implementing. The tenets guide long-term design. The specification governs the versioned quality contracts. The cutover decisions recorded in [docs/cutover.md](docs/cutover.md) govern retired policy and command surfaces. Keep implementation and technical documentation aligned with both. When work challenges either, record the decision in the governing document and explain it in the pull request. Work is tracked on the Linear `ROPE` team.

## Rules that come from the specification

- One plan, four verbs. `explain`, `check`, `fix` and `doctor` all read the plan the resolver produced. Nothing runs that `explain` would not have shown.
- Each verb writes its own files and no others. `explain`, `check` and `compare` write nothing. `compare` asks a tool for the list of files it would check on its own. Where an adapter replaced another engine that the repository still has set up, `compare` also runs both as checks, on the files of the plan, to set their findings side by side, and reads the old engine's config as data to set its rules beside the new one's. The old engine runs code from the repository, such as a config that is a script or a custom rule, only when the person running `compare` names that kind of code with `--allow-code`. Nothing in the repository can turn that on, and a run that was allowed code says so. `fix` writes the repository's own files. `doctor --fix` writes the Ropes setup: the presets and generated configs Ropes keeps under `.ropes/configs/`, and the one edit Ropes may make to a config a person wrote, the missing `extends` line. Where the repository keeps a record of unfixed findings in `.ropes/baseline.json`, `doctor --fix` also checks the whole repository and lowers that record, only for files that are gone and for counts under shipped rules the plan shows ran. `init` and `preset` do not. `init` and `preset` write through the same steps as `doctor --fix`. `init` can also carry supported native tool settings into a new `rope.toml` while preserving authored tool files. Adopt rule packs explicitly. `preset adopt` and `preset eject` move one tool's settings between its root config and its table in the Ropes config, and write those two files and the generated config only when `--yes` is given. `rules adopt` names rule packs in the Ropes config, and writes that one file only when `--yes` is given. `rules baseline` runs the plan as a check and records the findings policy would block in `.ropes/baseline.json`, and writes that one file only when `--yes` is given. These limits are about the repository. The standalone binary also keeps a stand-in `bun` in the user's cache folder, under any verb, and never in the repository; `docs/binary.md` describes it.
- The resolver in `policy/` is pure. It reads no files, spawns nothing, and gives the same plan for the same input.
- Engines sit behind the `Adapter` interface. The runner knows only that interface and never branches on an adapter's id. Adding an engine is one new folder under `adapters/` and one line in `adapters/registry.ts`.
- Argument parsing and printing belong to the CLI entry points. Core operations take typed requests and return data. `rope` and external consumers use the public `@ropes/core` exports; keep their quality logic in core. A future command-layer change must preserve the resolver and runner boundaries.
- A required step that could not run is incomplete, never passed. Exit codes are 0 for a completed run without blocking findings, 1 for blocking findings, and 2 for an incomplete or unusable run. Advisory findings remain visible, and incomplete wins.
- The plan, result and config shapes are provisional. An unknown schema or config version is an error, never a silent default.

`packages/core/tests/boundaries.test.ts` enforces the import rules above. If it fails, fix the import. Do not loosen the test to make room for it.

## How to work here

Use Bun and strict TypeScript: no `any`, no `as` casts, parse external input at the boundary. Add an abstraction only when a second caller exists. Keep files small: under 200 lines is healthy, and a file past 250 gets split along a seam it already has. Tests are offline and credential-free by default. A test that needs a real engine skips with a visible reason when the engine is absent, and CI runs it against the pinned version.

Run `./scripts/bootstrap.sh` in a fresh checkout, then `bun run check`. Do not hard-wrap Markdown prose. Work on a branch named for its Linear issue and keep the pull request in draft until CI passes. Use Conventional Commits.

Stacks and worktrees go through [Climb](https://github.com/outfitter-dev/climb). `climb.yaml` points its checks phase at `bun run check`, so `climb commit` runs the same gate as CI.

Package publication, repository visibility, and access changes need explicit authorization. The Ropes prerelease gate is [ROPE-18](https://linear.app/outfitter/issue/ROPE-18). The separate Outfitter repository owns the unscoped npm cutover.
