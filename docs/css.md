# CSS Linting (Tailwind v4 Spike & Decision)

## Spike Summary

Evaluated Biome CSS (`css.parser.tailwindDirectives: true`, `css.linter.enabled: true`) against `ast-grep` CSS rules on real Parks and Outpost Tailwind v4 stylesheets (`@theme`, `@theme inline`, `@utility`, `@variant`, `@custom-variant`, `@source`, `@layer`, `@apply`):

- **Biome CSS (`biome 2.6.8`)**: Checked all 6 Parks and Outpost Tailwind v4 stylesheets in 3ms with zero false positives on valid Tailwind v4 directives, while catching real CSS defects (`lint/suspicious/noDuplicateProperties`, `lint/correctness/noUnknownUnit`, `lint/suspicious/noEmptyBlock`, syntax errors) out of the box with structured JSON diagnostics.
- **`ast-grep` CSS**: Parses CSS trees for repo-specific custom structural rules, but ships no built-in CSS linter ruleset and would require reimplementing standard CSS correctness/suspicious rules by hand.

## Decision

1. **Adopt Biome CSS behind opt-in `[css] enabled = true` (`adapters/biome-css/`).** When no repository `biome.json`/`biome.jsonc` exists, Ropes passes `--css-parse-tailwind-directives=true` and `--css-linter-enabled=true` directly via Biome CLI flags with `--max-diagnostics=none`. Design-system token rules (such as Parks color-role rules) stay in Parks.
2. **Explicitly drop Lightning CSS** (a parser/transformer/minifier, not a CSS linter).
3. **Explicitly drop `stylelint`** (Node/PostCSS plugin sprawl unnecessary given Biome CSS).
4. **Explicitly drop adding a separate `oxfmt` engine adapter** (`bun-fmt` already formats CSS and reads `oxfmt` config via `compatibilityConfigs`).
5. **Keep `ruff` parked** until an adopting Python consumer needs it.
