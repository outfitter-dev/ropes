# Keep large files from growing

Suppose the repository allows 500 lines and `src/big.ts` already has 800. Oxlint reports one `max-lines` finding at 800 lines and still reports just one at 801. A [count of findings](baseline.md) cannot catch that growth. A numeric ceiling lets the file stay at 800 and makes line 801 fail the native rule.

## Set the limit and record existing sizes

Start with a working [Oxlint preset](presets.md). Check that `[lint]` has `enabled = true` and `preset = true` and that the root config uses `.ropes/generated/oxlint.ts`. Verify that `rope explain --json` selects the intended files for lint. Keep the repository's other settings and merge the rule into `ropes.toml`.

```toml
[tools.oxlint.rules]
"max-lines" = ["error", { max = 500 }]
```

Measure each existing oversized file using the rule's counting options. This example counts blank lines and comments. If you set `skipBlankLines` or `skipComments`, use the corresponding count from Oxlint. Review each path and size before adding it to `.ropes/baseline.json`. Keep unrelated entries. The record and its ceilings have separate versions.

```json
{
  "ceilings": {
    "max-lines": { "src/big.ts": 800 },
    "version": 1
  },
  "entries": {},
  "version": 0
}
```

`rope rules baseline` records finding counts. It does not create the initial numeric limits. Remove old `max-lines` counts for files you want the rule to protect. Ropes ignores that count while the file has a ceiling, but the count can apply again once the ceiling is gone.

## Check the result

```sh
rope doctor --fix --dry-run
rope doctor --fix
rope explain --json
rope check --json
```

Review the preview before applying. Inspect the resulting diff too. In Ropes 0.4.0 a preview can show a lower baseline and omit the corresponding change to the generated config. Commit the policy, baseline and managed setup together after checking the result. Leave the generated files to `doctor`.

In the plan, `maxLines.max` is 500 and `maxLines.ceilings` gives each active path, limit and source. Only limits above 500 produce overrides. In a disposable checkout, check the following cases with both `rope check` and the repository's native Oxlint command.

- Grow `src/big.ts` to 801 lines. The rule reports it. A new 501-line file and an 800-line copy at a new path also fail. Remove the test files before continuing.
- Shrink the original to 700 and run the sequence again. After a complete check of the file, `doctor --fix` lowers its record and regenerates the override. Line 701 now fails. Growth never raises the limit.
- Shrink it to 500 and repeat. The override disappears and the repository rule takes over.

An incomplete check exits 2. Resolve missing or incompatible tools before drawing conclusions. Inspect other findings separately, since passing the size rule alone says nothing about the rest of the preset.

## When the generated config exceeds the limit

A long list of overrides can make `.ropes/generated/oxlint.ts` exceed 500 lines itself. If Oxlint reports that file and you want to exempt it from this one rule, add this exception to `ropes.toml`.

```toml
[[tools.oxlint.overrides]]
files = [".ropes/generated/oxlint.ts"]

[tools.oxlint.overrides.rules]
"max-lines" = "off"
```

Regenerate and rerun the growth checks. Only the size finding on that one generated file should disappear. Keep other rules and the rest of the directory in scope.

The [size tests](../packages/core/tests/max-lines.test.ts) exercise lowering, copying, sparse checkouts and counting options.
