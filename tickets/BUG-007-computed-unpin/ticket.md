---
id: BUG-007
title: "Selecting computed - no pin does not remove the existing placeholder pin"
kind: bug
status: done
lane: direct
severity: medium
tag: v0.18.9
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

- [x] `pinUnset {group, variant, token}` and `groupPinUnset {group, token}` are
      staged ops and write instructions; `save-gio` runs `itr mapping unset`.
- [x] Computed removes a corpus pin at the chosen scope; a staging-only pin is
      cancelled with no write; no pin is a no-op.
- [x] Preview resolves to the computed ink immediately; origin is `computed`;
      field stays `computed` after Save/reload.
- [x] Set then computed supersedes the set (the plan keeps only the unset).
- [x] Tests cover disk pin -> computed (variant/group/bulk), cancel, argv,
      preview/origin, reload and plan ordering.
- [x] `make test`, `make conformance`, `make drift`, `make typecheck`,
      `make bundle` and `make ci` pass.
- [x] Annotated tag `v0.18.9`; composition pin `icme: v0.18.9` (applied by the
      parent composition session; see Deferred).

## What changed

| Path | Lines | Change |
| --- | --- | --- |
| `lib/workbench/engine.ts` | 73-163, 519-537, 769-832, 1177-1318, 1508-1655, 1760-1849, 2078-2085, 2400-2434, 2565-2579, 2462-2502 | new `pinUnset`/`groupPinUnset` ops and writes; staged unset maps; computed-aware `tokenFields`, `envFor`, `envFull`, `previewTokens`; scope-correct `stageScopedToken`; unset drawer/sync/preflight/commit/discard |
| `lib/workbench/manifest-verbs.ts` | 150-180 | pure `mappingUnsetArgv` (`mapping unset <icons.yaml> --icon ... [--variant ...] --placeholder ...`) |
| `lib/itr.ts` | 13-24, 177-180, 247-259 | `mappingUnset` executor + re-exports |
| `ui/workbench/save-gio.ts` | 12-17, 128-143, 216-234 | `pinUnset`/`groupPinUnset` step labels and `itr mapping unset` calls |
| `tests/workbench.mjs` | 253-501 | disk variant/group/bulk -> computed, cancel, exact argv, preview/origin, reload, plan order |
| `tests/workbench-fixtures.mjs` | 872-916 | `computed-unpin` end-to-end fixture |
| `tests/app-contract.test.mjs` | 525-539 | new ops, argv builder and save wiring guards |
| `README.md`, `CHANGELOG.md` | - | v0.18.9 behaviour |

## Evidence

Baseline: `main` at `5e6986c` (clean, `v0.18.8`), worktree
`.worktrees/BUG-007/`, branch `ticket/BUG-007-computed-unpin`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh create BUG-007 computed-unpin` | exit 0; `worktree=.worktrees/BUG-007/`, `branch=ticket/BUG-007-computed-unpin` |
| planning commit | `git show --stat ed3fe55` | ticket + INDEX only, 2 files |
| implementation commit | `git show --stat 4bef6b3` | 9 files, +653/-72 |
| variant unset + preview | `node tests/workbench.mjs` | `ok computed at drawing scope stages one variant unset`; `ok the plan is exactly one variant unset`; `ok the unset preview resolves to the computed ink`; `ok the computed preview is Save's bytes` |
| group unset | `node tests/workbench.mjs` | `ok computed at group scope stages one group unset`; `ok the exact group unset argv`; `ok the group computed preview is Save's bytes` |
| cancel + ordering | `node tests/workbench.mjs` | `ok set then computed on a staging-only pin writes nothing`; `ok set + unset for one target keeps only the unset`; `ok the plan writes pins before unsets` |
| bulk scope | `node tests/workbench.mjs` | `ok all states in this style stages one unset per pinned row`; `ok the bulk computed preview is Save's bytes` |
| reload | `node tests/workbench.mjs` | `ok the reloaded fixture has no pin` |
| fixture | `node tests/workbench-fixtures.mjs` | `fixture computed-unpin: PASS`; `27 / 27 PASS` |
| local gates | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make gates` | exit 0; tests pass `27 / 27 PASS`; conformance `tests 22 / pass 22 / fail 0`; drift `all checks passed`; `bundle OK: build/ags-icme.js (2609124 bytes)`; `typecheck OK: 0 errors in the ags-icme tree` |
| stock CI | `AGS_PLATFORM_DEV=... CONTRACTS_ROOT=... make ci` | exit 0; tests pass `27 / 27 PASS`; conformance `22` pass; drift `all checks passed` |
| release | `git rev-parse v0.18.9` / `git rev-parse v0.18.9^{commit}` | tag object `a00fbd88d50545199fa22edc4b7ccb30d007aa95`; commit `4bef6b325a5fb3e5e0686ff6712a9ef1618d6c89` |
| pushed | `git push origin main` + `git push origin v0.18.9` + `git ls-remote origin refs/heads/main refs/tags/v0.18.9` | main `5e6986c..377a657`; tag `[new tag] v0.18.9`; remote main `377a657cf2de9d5a94d174409e12e6f32a6e7a4e`, remote tag `a00fbd88d50545199fa22edc4b7ccb30d007aa95` |

## Deferred

- The composition pin `icme: v0.18.9` belongs to `dotfiles-v3`
  (`dotfiles/provisioning/apps.yaml`); this ticket's scope is the `ags-icme`
  repo only, so the parent composition session applies the pin. The release
  tag itself is immutable here.
- A scope-mismatched computed choice is intentionally a no-op: a variant
  unset cannot remove a group pin, and a group unset cannot remove a row
  override. The field defaults its scope selector to where the pin lives, so
  the normal flow removes the right level in one step.

