# Move legacy config to Ropes

Ropes reads repository policy from `ropes.toml` and generates setup files under `.ropes/generated/`. Repository commands exit 2 when they find `cinch.toml`, a `[cinch]` table in `outfitter.toml`, or `.outfitter/configs/`. Run `rope migrate` for a short message with the manual steps. It exits 2 and writes no files. `--json` returns the same guidance in the v8 error envelope.

1. Preserve the working policy and tool pointers in a revision you can recover. Move settings from `cinch.toml` to `ropes.toml`. For `outfitter.toml`, move only the `[cinch]` settings and keep unrelated tables in the shared file.
2. Review include, exclude, and override paths that reference the old managed directory. Update root tool references to their locations under `.ropes/generated/`. Preserve settings in tool config files your repository owns.
3. Remove the retired policy source and retire `.outfitter/configs/` from the checkout. Other contents of `.outfitter/` can stay in place.
4. Preview regeneration with `rope doctor --fix --dry-run`. Review the diff, run `rope doctor --fix`, then verify with `rope check`.

For a converted repository, the policy, managed files, and root tool references belong in the same reviewed change.

## Upgrading from v0.2.x (`rope.toml` and `.ropes/configs/`)

Ropes v0.3.x uses `ropes.toml` as the root policy file and consolidates managed presets and generated tool configs under `.ropes/generated/`.

1. Rename `rope.toml` to `ropes.toml` (having both exits 2 with a conflict error; having only `rope.toml` exits 2 with rename guidance). Update any `.taplo.toml` schema binding to `ropes.toml` and `ropes.schema.json`.
2. Preview regeneration with `rope doctor --fix --dry-run` and apply with `rope doctor --fix`. Ropes writes `.ropes/generated/*` and automatically updates Ropes-generated `.rumdl.toml` pointers.
3. Update authored root tool configs (`oxlint.config.ts`, `oxfmt.config.ts`, `tsconfig.json`) to import/extend `./.ropes/generated/...`, remove the old `.ropes/configs/` directory, and verify with `rope doctor` and `rope check`.
