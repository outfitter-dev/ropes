# Deterministic AST Codemods

Ropes separates routine single-file lint/format autofixes from structured syntax-tree codemods:

- **Native `oxlint` / `oxfmt` plugin autofixes**: preferred for single-file TypeScript and JavaScript fixes that belong in a reusable lint or formatting plugin enforced on every commit.
- **`ast-grep` YAML codemod rewrites (`rope codemod`)**: preferred for multi-format config/code migrations and one-off API transitions where you want an explicit dry-run preview, deterministic apply receipt, and post-migration audit.

## Workflow

Store repository-local YAML rewrite rules under `.ropes/codemods/<name>.yml` (or pass any repository-relative rule path):

```sh
# 1. Dry-run preview (default; mutates nothing, prints diff + JSON receipt)
rope codemod --rule .ropes/codemods/rename-api.yml [path...] --json

# 2. Apply deterministically (idempotent on rerun)
rope codemod --rule .ropes/codemods/rename-api.yml --apply [path...] --json

# 3. Audit zero open occurrences remain (exit 0 clean, 1 matches persist, 2 incomplete)
rope codemod --rule .ropes/codemods/rename-api.yml --audit [path...] --json
```

All three modes respect `exclude` globs in `ropes.toml`, verify target files are regular files inside the repository without extra hard links before writing, and never perform LLM-driven semantic rewrites.
