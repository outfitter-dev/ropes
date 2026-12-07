# Ropes skills

Skills for setting up and using Ropes repository quality checks. The `ropes` skill routes requests to setup, adoption, reference guidance, coverage audits and Rigging inspections.

## Install

After a release is approved, Claude Code users can install the repository marketplace with `/plugin marketplace add outfitter-dev/ropes` and `/plugin install ropes@ropes`. Codex users can run `codex plugin marketplace add outfitter-dev/ropes --ref main` and `codex plugin add ropes@ropes`.

The adoption workflow requires a Ropes CLI with `compare` and `rules baseline`. Verify the command capabilities before using a published CLI. During development, an identified source checkout can supply those commands.

## Author and verify

Edit skills under `.skillset/plugins/ropes/skills/`. Run `bun run skillset:build` to preview output, then `bun run skillset:build --yes` to regenerate the plugin and provider marketplace files. Run `bun run skillset:check` and `bun run check` before submission.

The plugin version and generated package belong to this repository. A separate marketplace can reference a versioned plugin in this repository through Skillset's external marketplace entries.
