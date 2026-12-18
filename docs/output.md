# Output

Run `rope schema` to list the available schemas. `rope schema explain`, `rope schema check`, and `rope schema fix` describe the ordinary structured reports. The `--migration` variants use `rope schema explain migration` and `rope schema check migration`. `explain --trace`, `explain --rule`, `migrate`, and `policy` have separate response shapes outside this listing. `migrate` currently returns manual guidance as an error response. `rope schema config` prints the schema for `ropes.toml`. Preset and rule commands have schemas for each JSON report, such as `rope schema preset adopt` and `rope schema rules list`.

Commands print plain text for people or one structured document with `--json`. `policy snapshot` always prints its JSON artifact. Output can be piped without a terminal.

## Compatibility

Config and JSON formats remain provisional. Publishing a package does not freeze either format. Pin matching versions of `@ropes/cli` and `@ropes/core` and validate each report against the schema from that version.

Keep `pilot = 0` in `ropes.toml`. A missing or unknown marker in a policy file stops commands that load the policy with exit 2. You can still run `rope schema` to inspect the expected format. With no policy file, documented defaults apply. The marker identifies the config format independently of any report version.

Choose the schema by command and options before checking `schemaVersion`. The reports below share version 8 but answer different questions. Keeping their fields in place lets existing readers continue to extract a result, a setup diagnosis, a rule list or a comparison without a migration.

| Command | Fields to read | Schema command |
| --- | --- | --- |
| `rope check --json` | `outcome`, `plan`, `steps`, `passed` | `rope schema check` |
| `rope doctor --json` | `result`, `settings`, `tools` | `rope schema doctor` |
| `rope rules list --json` | `packs`, `enabled` | `rope schema rules list` |
| `rope compare --json` | `verdict`, `compared`, `notCompared` | `rope schema compare` |

Reject an unsupported version even if familiar fields are present. When upgrading, run the command again with the pinned CLI and validate the fresh report. Keep archived evidence in its original format.

## Report versions

The current shared output version is 9. Ropes-owned finding IDs are `ropes/managed-file`, `ropes/preset-dependency`, `ropes/fix-conflict`, `ropes/unused-disable`, and `ropes/unknown-disable`. Plans identify Ropes’ built-in setup steps with `tool: "ropes"`.

`parsePlan` and `parseResult` reject older versions, including version 6, version 5 and version 4 plans and results and version 3 results with `cinch/` finding IDs. Rerun the command to produce current qualification evidence. The offline repair reader preserves version 6, version 5, version 4, version 3 and version 2 observations and their original IDs verbatim. New repair submissions require current results. Repair records and policy snapshots retain their own version 1 envelopes. Cleanup reports use envelope version 1 and require the current output version for nested plans and results. Rerun cleanup to replace an older report before qualification.

Version 8 also rejects version 7 plans and results in `parsePlan` / `parseResult` while preserving version 7 observations verbatim in the offline repair reader. Version 8 normalizes `plan.paths` via `policies`, `stepProfiles`, and `profiles` lookup tables and summarizes clean passed batch steps in `passed` (by `plan.batches` index) while preserving 100% lossless per-file completion evidence and `parseResult` / `parsePlan` compatibility. `rope check --summary --json` adds an opt-in, separately versioned summary contract (`schemaVersion: 1`, `rope schema check summary`, `parseSummary`) for bounded agent and log consumption. Consumers upgrading from output version 7 (including Forge qualification tracked in [FOR-116](https://linear.app/outfitter/issue/FOR-116)) must decode normalized schema 8 reports via `parseResult` / `parsePlan` (or `decodeResult` / `decodePlan`) and rerun commands before qualifying results.

Version 9 adds an optional `project` to plan steps and step results. A project engine, such as the TypeScript check of an explicitly named compiler config, can start once per project, and two projects that read the same file report separate steps for it. The step identity is the adapter, the project when present, and the path, and `passed` batches carry their project. `parsePlan`, `parseResult` and `rope inspect` read version 8 documents and saved runs as version 9. Version 8 named a project only on its batch, and a file sat in at most one batch per adapter, so each version 8 step takes its batch's project whether it passed, found something or did not run. The offline repair reader keeps version 8 observations verbatim.

[Inventory](compare.md#trace-a-bun-script-before-choosing-gates) uses its own report version 9. Version 8 readers need to account for workspace-qualified script chains and optional obligation evidence. Run `rope schema inventory` to inspect the current contract.

## Text

The default. It has no color, no cursor movement and no prompt, so it reads the same in a terminal, a pipe and a log. Clean `rope check` runs collapse delegated paths into a grouped summary line and cap repetitive findings per rule with explicit omission counts; repo-wide `rope explain` groups files sharing identical policy and step profiles. Pass `--verbose` (or explicit paths to `explain`) for per-path detail. Text wording may change in any release; scripts should read `--json`.

## `--json`

A successful command prints one JSON document on stdout. Versioned command reports carry `schemaVersion`; `rope schema` emits JSON Schema with its own `$schema` declaration.

```sh
rope check --json | jq -r '.outcome'
rope check --json | jq -r '.steps[].findings[] | "\(.path):\(.range.start.line) \(.message)"'
rope fix --dry-run --json | jq -r '.changed[]'
rope explain README.md --json | jq '.paths[].steps'
rope preset --json | jq -r '.presets[].files[] | select(.state != "current") | .path'
```

A command that ran reports on stdout, whatever it found. The exit code says which: 0 clean, 1 findings remain, 2 incomplete.

A command that could not run at all prints nothing on stdout. Its reason goes to stderr and it exits 2. With `--json` the reason is one line of JSON:

```json
{
  "error": { "message": "no-such-file.md does not exist." },
  "schemaVersion": 9
}
```

## `rope schema`

Prints the JSON Schema of a command's `--json` document, so a filter can be written without running the command first.

```sh
rope schema                 # the names
rope schema check           # what `rope check --json` prints
rope schema doctor          # what `rope doctor --json` prints
rope schema preset add      # `preset add` and `preset update` print a fix report
rope schema failure         # the stderr document above
rope schema check | jq '.properties | keys'
rope schema config          # the config file, not an output
```

Schema generation loads no repository policy and starts no engines. The installed launcher still resolves the repository-pinned CLI. The schemas come from the same definitions Ropes checks its own output against. They are the unstable pilot format, and `schemaVersion` changes when they do.

`rope schema config` prints the JSON Schema for `ropes.toml`, generated from the loader's definition so editors and Taplo can flag unknown settings before a run. The same schema is checked in at `packages/core/schemas/ropes.schema.json`, and the schema test checks that generated and checked-in output agree.

## Out-of-tree run reports and `rope inspect`

Every completed `rope check` atomically writes an immutable run report outside the repository under `$ROPES_STATE_HOME` (or `$XDG_STATE_HOME/ropes/runs/`, falling back to `~/.local/state/ropes/runs/`), partitioned by a hash of the canonical worktree root so concurrent worktrees never collide or share an implicit `latest`. Before writing, Ropes verifies that both the state root and target directory—including any symlinked ancestor—resolve strictly outside the enclosing checkout.

Retention is bounded per worktree (20 most recent runs). If persistence fails (for example in a read-only sandboxed `$HOME` or when a configured state path resolves inside the checkout), Ropes emits a visible notice without altering the underlying check verdict, exit code, `--json`, or `--summary` output. Saved run reports are read-only inspection records and are never consulted to skip, cache, or qualify a later run.

Use read-only `rope inspect [latest|<runId>]` to query saved runs without re-running engines:

```sh
rope inspect --list
rope inspect latest --file src/app.ts
rope inspect latest --rule no-console --adapter oxlint --json
rope inspect latest --plan --jq '.plan.batches | map(.adapter)'
```

## Filtering JSON output with `--jq`

Every JSON-capable command accepts `--jq <expr>` to filter its JSON output natively using embedded WebAssembly `jq` (loaded lazily on first use). `--jq` validates syntax before running side-effectful commands and executes strictly after computing the command verdict, so a valid filter returning `false` or empty output still preserves exit codes 0, 1, and 2.
