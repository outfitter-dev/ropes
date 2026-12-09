# Try a rule before making it blocking

The pilot accepts an advisory level, a blocking level, or a UTC deadline for a shipped rule ID. Enforcement applies to the selected files covered by an enabled, adopted pack and rule.

```toml
pilot = 0
include = ["**/tsconfig.json"]

[rules]
enabled = true
packs = ["config"]

[rules.enforcement]
"config/tsconfig-extends" = "advisory"

[[overrides]]
paths = ["packages/ready/**"]
[overrides.rules.enforcement]
"config/tsconfig-extends" = "blocking"
```

The root setting applies to selected paths unless an ordered override replaces it. The last matching override that states a level wins for that rule. Overrides that omit the level inherit the preceding choice. `explain` includes the effective value and its authored file/key in each path's policy. Unknown rule names and levels are config errors.

```sh
rope explain packages/trial/tsconfig.json packages/ready/tsconfig.json --json
rope check packages/trial/tsconfig.json packages/ready/tsconfig.json --json
```

The same missing-extends diagnostic remains an error from the engine at both levels. Each explicitly governed finding carries its effective `enforcement.level` and `enforcement.source`. Advisory-only completed checks exit 0 and report the advisory count. A blocking match exits 1. A required tool that cannot run yields exit 2, including when other steps have already reported matches. The step's native `findings` status remains a record of its diagnostics, while the shared result verdict applies enforcement.

## Set a level for a tool's own rule

A finding from a tool names the tool as its `source` and the tool's own rule as its `rule`. Name the two with a slash between them to set a level for that rule. `<tool>/*` sets one level for every rule the tool reports.

```toml
[lint]
enabled = true

[rules.enforcement]
"oxlint/*" = "advisory"
"oxlint/eslint(no-debugger)" = "blocking"
"rumdl/MD013" = "2027-02-01"
"bun-check/TS2322" = "advisory"
```

Copy both parts from a finding in `rope check --json`. Ropes checks only the tool name, because each tool owns its list of rules, so a misspelled rule matches nothing and changes nothing. A name with an unknown tool is a config error. When more than one setting fits a finding, a shipped rule ID wins, then the tool's named rule, then `<tool>/*`. Overrides and deadlines work as they do for shipped rules. These settings need no pack and no `rules.enabled`; they apply wherever the tool runs.

A tool's level reaches only the tool's own rules. Three kinds of finding stay blocking under it: a `syntax` finding, which means the tool could not parse the file and checked nothing in it; a report Ropes makes about the tool, such as `ropes/fix-conflict` or a shared setting that two configs state differently; and anything from the adapters that keep the Ropes setup, which cannot be named here at all. Naming one of the first two after a tool, as in `"oxlint/syntax"`, is a config error. The type check reports a file that does not parse as `syntax`, with the compiler's code in `nativeRule`, and the editor settings check does the same for a file that is not valid text in its charset. One narrower case can be set: rumdl's `code-block-parse`, where a single code block in a Markdown file did not parse and the rest of the file was still checked.

A repository that starts with many findings can set `<tool>/*` to advisory, see every finding at exit 0, and then move rules to blocking or to a deadline one at a time. A rule with too many findings to fix at once can also be blocking for new code only: [a recorded baseline](baseline.md) holds the findings a file already has.

## Discover and adopt packs

Run `rope rules` or `rope rules list` to inspect each shipped pack's state and the repository's local rules. The report shows where a pack is relevant, whether the policy adopts it, and whether rules are enabled. An adopted pack whose files fall outside selection carries a note naming the policy and the selection to review.

`rope rules adopt config` previews the policy edit. Add `--yes` to apply it, or combine `--yes --dry-run` to retain the preview. A repeat adoption produces no change. An existing rollout enabled only through path overrides keeps that scope when packs are adopted. If the active policy changes during planning, adoption stops so the saved edit can be reviewed before retrying. Adoption writes the active `ropes.toml` and leaves the Git index untouched. A repository without a policy config is directed to `rope init` first.

## Preview a shipped rewrite

The optional `config-spelling` pack changes the exact lowercase `"esnext"` value of `compilerOptions.module` in `tsconfig.json` to `"ESNext"`. TypeScript treats both spellings as the same module kind. Adopt the pack explicitly and inspect the patch before applying it.

```sh
rope rules adopt config-spelling --yes
rope fix --dry-run tsconfig.json
rope fix tsconfig.json
```

Only selected files covered by the adopted rule are eligible. Adding `"config-spelling/tsconfig-module-esnext"` to `[rules] off` turns the rule off. Local rules remain report-only, including local rules with a native ast-grep `fix` field.

## Set a deadline

Replace a level with a quoted calendar date, for example `"config/tsconfig-extends" = "2027-02-01"`. The rule is advisory before February 1 and blocking from midnight UTC on February 1. The same override order applies to deadlines and fixed levels. Each active path policy shows the resolved level, its source, and `blockingAt`. Unadopted or disabled rules and paths outside the rule's scope contribute no transition.

```sh
rope check packages/trial/tsconfig.json --at 2027-01-31T23:59:59.999Z --json
rope explain packages/trial/tsconfig.json --at 2027-02-01T00:00:00Z
```

`explain` and `check` accept an explicit UTC instant with seconds and optional milliseconds. Both mark that output as simulated and leave the checkout untouched. An ordinary check samples the current clock once. Machine output records the instant at `plan.evaluation.at`, the simulation flag, and `nextTransitionAt` when an active rule in that selection has a future deadline. Consumers qualifying a current check must require an observed result and rerun it once its next transition arrives. These fields describe only the selected files.

## Existing adoption behavior

Rules with no new setting keep their blocking behavior. A pack still runs only when the config names it, `rules.enabled` is on, relevant files exist, and the pack or rule has not been disabled. Relevant file discovery can suggest adoption. It supplies no adoption or enforcement choice by itself.

The automatic-enable assumption in ROPE-61 was superseded by explicit pack adoption in ROPE-63. This proof keeps that shipped behavior. The earlier ROPE-63 warning-period sketch is represented here by an explicit advisory choice that a maintainer can review. Native warning severity also retains its current blocking behavior unless the rule has an explicit advisory policy. This slice does not reinterpret an existing pack's rules when upgrading.

## Versioned result contract

The provisional plan and result contract uses version 8. A completed result can be clean while retaining native findings when they are all advisory. Consumers must check the version before interpreting a verdict, then use the evaluation data to identify simulations and expired observations. The offline repair reader can also display records that embedded version 7, version 6, version 5, version 4, version 3 or version 2 observations, preserving their original finding IDs. These archived records are read-only evidence; current qualification requires version 8 results.

`rope schema check` and the generated config schema describe these fields. The [level proof](../packages/cli/tests/enforcement.test.ts) and [UTC boundary proof](../packages/cli/tests/deadline.test.ts) exercise the shipped rule using the real engine.
