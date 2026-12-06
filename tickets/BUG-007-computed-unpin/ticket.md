---
id: BUG-007
title: "Selecting computed - no pin does not remove the existing placeholder pin"
kind: bug
status: in-progress
lane: direct
severity: medium
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-007/
branch: ticket/BUG-007-computed-unpin
repro: "In the drawing manager, open a row whose {{COLOR_ACCENT}} has a variant or group pin, select '(computed - no pin)' for the token, press Save staged placeholders, then reload: the pin is still present in icons.yaml and the preview keeps the pinned color."
observed: "stageScopedTokens() treats the empty/computed value as 'write nothing' (engine.ts:1447-1452), so no mapping unset is staged; previewTokens() also skips empty values (engine.ts:1191-1193), so the preview keeps the pinned color."
expected: "Selecting computed - no pin stages the matching itr mapping unset at the chosen scope (This drawing / All states in this style / Whole group), the preview immediately resolves to the computed ink (origin 'computed'), Save writes 'itr mapping unset ...', and the field stays computed after Save/reload."
---

# Selecting computed - no pin does not remove the existing placeholder pin

## Repro

Open a drawing whose token has a variant or group pin, select
**(computed - no pin)**, then **Save staged placeholders** and reload.

## Observed

- `stageScopedTokens()` clears the staged set and then `continue`s on an empty
  value, so no unset is staged (`lib/workbench/engine.ts`).
- `previewTokens()` skips an empty value, so the preview keeps the old pin.
- The physical `color_mappings` entry is left untouched.

## Expected

- The computed choice is the unpin operation. When a corpus pin exists, stage
  `pinUnset` (variant scope) / `groupPinUnset` (group scope), or the bulk of
  variant unsets for **All states in this style**.
- A pin that exists only in staging is simply removed; no write is staged.
- No pin anywhere is a no-op.
- The preview resolves to the computed value after the unset and the origin
  reads `computed`; after Save/reload the field is still `computed`.
- `save-gio` runs `itr mapping unset <icons.yaml> --icon <group>
  [--variant <variant>] --placeholder <token>` (itr v0.6.1).

## Fix notes

Add the two staged ops (`pinUnset`, `groupPinUnset`), their write
instructions, the pure argv builder and the GJS executor case. Teach
`tokenFields`, `envFor`, `envFull` and `previewTokens` about staged unsets and
make `stageScopedTokens` translate an empty value into the scope-correct
unset. Order unsets with the pins and make a set followed by the same target's
unset supersede the set (never both). Regression tests cover disk pin ->
computed (variant/group/bulk), set -> computed cancel, exact save argv,
preview/origin, reload, and plan ordering.

## Acceptance

- [ ] `pinUnset {group, variant, token}` and `groupPinUnset {group, token}` are
      staged ops and write instructions; `save-gio` runs `itr mapping unset`.
- [ ] Computed removes a corpus pin at the chosen scope; a staging-only pin is
      cancelled with no write; no pin is a no-op.
- [ ] Preview resolves to the computed ink immediately; origin is `computed`;
      field stays `computed` after Save/reload.
- [ ] Set then computed supersedes the set (the plan keeps only the unset).
- [ ] Tests cover disk pin -> computed (variant/group/bulk), cancel, argv,
      preview/origin, reload and plan ordering.
- [ ] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [ ] Annotated tag `v0.18.9`; composition pin `icme: v0.18.9`.
