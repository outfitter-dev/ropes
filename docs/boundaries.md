# Architectural Boundary Enforcement Map

This document maps every architectural boundary check in `packages/core/tests/boundaries.test.ts` to its placement on Ropes' enforcement ladder:

1. **Tier 1 — Native `oxlint`** (`no-restricted-imports`, `no-restricted-globals`, per-directory `overrides`): runs in editors, standalone `oxlint`, and `rope check` with zero custom plugin code.
2. **Tier 2 — Prebuilt Ropes `oxlint` plugin** (`.ropes/generated/oxlint-plugin.mjs`, built from `packages/oxlint-plugin` and kept beside `.ropes/generated/oxlint.ts` by `rope doctor --fix`): lexical relative-path rules that native `oxlint` cannot express (`ropes/layer-boundaries`, `ropes/no-deep-relative-imports`), covering static imports, type-only imports, dynamic imports, and re-exports.
3. **Stays a test** (`packages/core/tests/boundaries.test.ts`): non-import source-text checks and directory-presence assertions that do not belong in a linter.

## Mapping of `packages/core/tests/boundaries.test.ts`

| Test in `boundaries.test.ts` | Target tier | Exact mechanism | Notes |
| --- | --- | --- | --- |
| `every layer imports only from the layers it is allowed to` | Custom plugin rule | `ropes/layer-boundaries` with `root = "packages/core/src"` and the `layers` matrix | Native `no-restricted-imports` cannot resolve relative specifiers across arbitrary nesting depths to compute the target layer. |
| `only cli.ts parses arguments` | Tier 1 native `oxlint` | `no-restricted-imports` banning `"node:util"` in an override for `packages/core/src/**/*.ts` | Directly expressible as a native package-name ban. |
| `the resolver, the contracts and the renderers perform no I/O` | Tier 1 native `oxlint` | Override for `packages/core/src/{contracts,policy,render}/**/*.ts` with `no-restricted-imports` (`node:fs`, `node:fs/promises`, `node:child_process`, `node:process`, `bun`) and `no-restricted-globals` (`Bun`) | Pure-layer bans map directly to native Oxlint rules. |
| `only the registry and an adapter's own folder name a concrete adapter` | Custom plugin rule | `ropes/layer-boundaries` (`isolated = [{ dir = "adapters", allowFrom = ["adapters/registry.ts"] }]`) | Lexical relative resolution catches any non-adapter import landing inside `adapters/<engine>/`. |
| `only the registry and an engine's own folder mention the engine` | Stays a test | Keep in `boundaries.test.ts` | Scans comments and string literals across dynamically discovered `adapters/<engine>/` directories; not an import boundary. |
| `an engine's folder is imported only from inside it and by the registry` | Custom plugin rule | `ropes/layer-boundaries` (`isolated = [{ dir = "adapters", allowFrom = ["adapters/registry.ts"] }]`) | Enforces sibling-folder isolation inside `adapters/` while allowing intra-folder imports and `adapters/registry.ts`. |
| `only the adapter that takes over from a tool mentions that tool` | Stays a test | Keep in `boundaries.test.ts` | Scans comments and string literals for dynamically discovered `migrate/<from>/` names; not an import boundary. |
| `the layout has the layers the boundary rules describe` | Stays a test | Keep in `boundaries.test.ts` | Directory-presence invariant; per Ropes and Rigging boundaries, missing-directory assertions stay in the test suite. |
| `rope uses core through its package exports, and core does not depend on rope` | Tier 1 native `oxlint` + custom plugin rule | Native `no-restricted-imports` banning `"@ropes/cli"` in `packages/core/src/**/*.ts` plus `ropes/no-deep-relative-imports` with `packageRoot = "packages/core"` / `"packages/cli"` | Bans both package-name imports and relative traversals that escape the owning package root. |

## Opting into `ropes/*` rules in `ropes.toml`

When `[tools.oxlint]` configures any `ropes/*` rule (top-level or inside `overrides`), `rope doctor --fix` automatically writes `.ropes/generated/oxlint-plugin.mjs` beside `.ropes/generated/oxlint.ts` and injects it into `jsPlugins` via `fileURLToPath(new URL("./oxlint-plugin.mjs", import.meta.url))` so editors, standalone `oxlint`, and `rope check` load the same plugin with zero external package installation.

```toml
[lint]
enabled = true
preset = true

[[tools.oxlint.overrides]]
files = ["packages/core/src/**/*.ts"]

[tools.oxlint.overrides.rules]
"ropes/layer-boundaries" = [
  "error",
  { root = "packages/core/src", layers = { contracts = [
    "contracts",
  ], render = [
    "contracts",
    "render",
  ] }, isolated = [
    { dir = "adapters", allowFrom = [
      "adapters/registry.ts",
    ] },
  ] },
]
"ropes/no-deep-relative-imports" = [
  "error",
  { maxParentDepth = 2, packageRoot = "packages/core" },
]
```
