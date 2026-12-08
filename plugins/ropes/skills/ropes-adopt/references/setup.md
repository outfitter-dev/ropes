# Repository setup procedure

Use this procedure from `ropes-init` or the setup stage of `ropes-adopt`. Work from the intended repository root. Keep reports in the session or an authorized evidence location outside that repository, so reports do not alter subsequent file selection.

## Establish prerequisites

1. Read repository instructions, check the branch and worktree status, and preserve existing edits. Setup requires Git with an initial commit and readable HEAD and index, or Git-colocated jj. Ask before creating repository history when it falls outside the request.
2. Identify the repository’s package manager and runtime policy. Ropes’ npm executable requires Bun, even when the target repository uses npm, pnpm, Yarn or another runtime for its own code. Keep the target’s package manager and lockfile. Use that package manager’s exact development-dependency installation flow if authorized, and verify Bun is available. A repository may instead pin a supported standalone binary and checksum through its existing tool manager. Consult the installed release’s package and binary documentation before selecting the route.
3. Identify the actual executable and run its version and help commands. Pin an immutable published version or, for an explicitly authorized source pilot, record the source revision and entry point. Inspect help for every command the caller needs. Adoption requires `compare` and `rules baseline`, which `@ropes/cli@0.1.0` does not provide. Stop that adoption path on an incompatible release and report the required capability. An identified source pilot can establish source behavior while public-install acceptance remains pending.
4. Inspect existing `ropes.toml` (or legacy `rope.toml` / retired policy), package scripts, hooks and CI. Survey native tool configuration, including `tsconfig.json`, `oxlint.config.*`, `.oxlintrc*`, Oxfmt config and `.oxfmtrc*`, `.rumdl.toml`, `rumdl.toml`, `.config/rumdl.toml`, `knip.json`, `pyproject.toml`, `bunfig.toml`, `.editorconfig`, `sgconfig.yml` and `sgconfig.yaml`. Include nested configs used by the repository. Managed presets and generated configs live under `.ropes/generated/`. The installed tools and Ropes version determine which formats apply.
5. Use the repository’s pins for required engines and preset packages. Where a pin is missing, consult the selected Ropes release’s documented compatibility and propose a concrete version. If compatibility evidence cannot identify one, report the decision needed before installation. Record engine binaries and packages separately. A passing `init` does not establish that all engines are installed.

## Preview and apply

The commands below use `rope` as the selected executable. Substitute the verified local executable or recorded source entry point consistently.

```sh
rope init --json
```

Read the exit code and report together. The report includes `changed`, `diff`, `dryRun` and `result` when setup reached the reporting stage. Inspect every proposed file, native setting carried forward, enabled check, and generated config.

- Exit 0 means the preview completed. Review its diff before applying it.
- Exit 1 means findings prevent a clean setup. Follow the reported finding. Missing preset dependencies require the compatible pinned packages. Conflicting, blocked or stale configuration requires examining the named file and choosing the appropriate repair. Repeat the preview after resolving the cause. Running `--yes` alone does not clear it.
- Exit 2 means the run is incomplete or unusable. Report the cause and resolve it before applying. Retired policy requires the installed version’s migration guidance.

With a reviewed preview and authorized writes, apply it.

```sh
rope init --yes --json
```

Read the applying result, then review the actual diff. Existing Ropes config is retained by init. Compatible native settings may be carried into a new config, while authored tool configs and existing scripts and hooks remain part of the repository’s setup. Init adopts no rule packs. Read the resulting config to identify the checks it enabled, including the starter Markdown preset and TOML check. Add a rule pack explicitly only when the requested policy calls for it.

## Verify setup and coverage

```sh
rope doctor --json
rope explain --json
rope check --json
```

Use doctor to verify active engine availability and setup. For doctor exit 1, examine each finding and preview an appropriate repair with `rope doctor --fix --dry-run --json`. Apply `rope doctor --fix --json` only when those writes fit the request and the reviewed repair. Its write scope includes lowering an existing baseline after a whole-repository check. Review that baseline change too. Rerun doctor after repair. For exit 2, report incomplete inspection and resolve or hand off the stated cause.

Read explain’s selected paths, enabled checks and exclusions. Confirm each intended file kind reaches its intended check. A plan with zero relevant files requires explaining the selection gap before declaring setup verified. Read check’s exit code and completed steps. Exit 1 can be an expected first set of content findings. Exit 2 leaves checks unverified. Record advisory findings and the actual scope even when the exit is 0.

Use the repository’s existing gates to check that setup composes with its workflow. Review the exact `@ropes/cli` dependency pin and the package manager’s lockfile together, and include both in the setup commit through the repository’s delivery workflow. Keep installed `node_modules` untracked. For a draft-only task, return those changes for review at the requested endpoint. The npm launcher requires readable Git HEAD and index and rejects tracked installation files. Committing the manifest and lockfile records the pin for delivery. For standalone setup, give the caller the setup status, first content findings and any incomplete steps. For adoption, return this evidence and resume comparison in `ropes-adopt`.

Current command contracts are documented in the Ropes repository’s [presets guide](https://github.com/outfitter-dev/ropes/blob/main/docs/presets.md), [exit codes](https://github.com/outfitter-dev/ropes/blob/main/docs/exit-codes.md), and [binary guide](https://github.com/outfitter-dev/ropes/blob/main/docs/binary.md), and [installation selection](https://github.com/outfitter-dev/ropes/blob/main/docs/launcher.md). Use the documentation at the selected release or source revision when its behavior differs from main.
