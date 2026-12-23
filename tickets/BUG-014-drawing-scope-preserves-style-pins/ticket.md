---
id: BUG-014
title: "Editing a single drawing at This drawing scope wipes staged style color rules"
kind: bug
status: done
lane: direct
severity: high
tag: v0.63.7
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-014/
branch: ticket/BUG-014-drawing-scope-preserves-style-pins
repro: "In the Colors editor define a style color rule (Defined for the <style> style card), then apply a color/opacity to a single drawing at This drawing scope (single shape or Select whole drawing) for the same token; or run the engine cases in tests/workbench.mjs (drawing-scope preserves style pins) / fixture drawing-scope-style-pins."
observed: "clearStagedPin(group, token) in stageScopedToken and addPlaceholder drops the token's pending set/unset in every scope, including stagedStyleTokens/stagedStyleTokenUnsets (and stagedGroupTokens/stagedGroupTokenUnsets), so the staged style rule disappears from Defined for the <style> style and its stylePin op vanishes from the save plan. Opacity drawing-scope edits go through stageScopedTokens and hit the same wipe."
expected: "A drawing-scope variant pin/unset (color or opacity, single shape or whole drawing) only supersedes that row/variant's pending pin state within the drawing layer. Staged style pins/unsets and group pins/unsets for the token stay intact, the style card keeps listing the rule, the stylePin remains in the save plan, and the variant override wins only for that drawing in preview/render (precedence defaults < group < style < variant). Style-scope apply still normalizes and handles redundant variant pins; group-scope behavior is unchanged; Remove still undoes a style apply and does not clobber a later variant override."
---

# Editing a single drawing at This drawing scope wipes staged style color rules

## Repro

- Engine regression:
  `node tests/workbench.mjs` (the drawing-scope style-preservation cases)
  and `node tests/workbench-fixtures.mjs` (fixture
  `drawing-scope-style-pins`).
- Live: open the Colors editor, define a style rule (it appears under
  **Defined for the `<style>` style**), then switch **Apply to** to
  **This drawing**, select a shape (or **Select whole drawing**) and apply a
  color/opacity.

## Observed

`addPlaceholder()`'s drawing-scope path called `clearStagedPin(group, token)`
before staging the variant pin, and `stageScopedToken()` (used by live opacity
at drawing scope) did the same. `clearStagedPin` is the pre-style-layer
REQ-026 single-swap helper and deletes the token's pending set/unset in every
scope — variant rows, group, and every style — so the staged
`style_mappings[style][token]` entry vanished. `styleMappingsOf()` then
returned no rule, the bottom **Defined for the `<style>` style** card lost the
entry and the `stylePin` op disappeared from the save plan. The same helper
also wiped staged group pins/unsets, and `removeStylePinResult()`'s no-record
path and `addPlaceholderAtStyle()` cleared layers outside their own.

## Expected

- Drawing-scope staging supersedes only that variant row's pending pin state
  within the drawing layer; staged style sets/unsets and group sets/unsets for
  the token survive, as do on-disk style and group mappings.
- Style-scope apply keeps normalizing and handling redundant/dead variant pins
  per REQ-029; group-scope behavior is unchanged; REQ-026 same-layer
  single-swap still holds (a token cannot have two pending values in the same
  layer).
- The style card keeps listing style rules regardless of the selected drawing
  or apply scope, Change/Remove keep working, and Remove undo (BUG-011) still
  restores the style apply without clobbering a variant override added later.
- Preview/render keeps three-layer precedence: variant override wins for that
  drawing only, other drawings follow the style rule, and the save plan keeps
  both the variant pin and the style rule.

## Fix notes

Root cause confirmed: `clearStagedPin` in the drawing-scope paths
(`lib/workbench/engine.ts` `stageScopedToken` and `addPlaceholder`) cleared
the token's staging across every layer, erasing staged style/group pins that
now coexist with the variant layer under REQ-029 precedence.

- New per-layer clears: `clearVariantStagedPin` drops only one row's pending
  variant set/unset, `clearStyleStagedPin` drops only one style's pending
  set/unset, and `reconcilePinScope` removes a stale global scope hint. The
  full `clearStagedPin` remains for group-scope replacement and the BUG-011
  staging restore snapshot.
- `stageScopedToken` drawing scope and `addPlaceholder` drawing scope clear
  only the targeted variant row; style/group layers and on-disk mappings stay.
  Style scope replaces only its style layer and still runs
  `cleanupRedundantVariantPins`; `addPlaceholderAtStyle` clears its style
  layer plus staged variant rows inside that style (group/other styles stay).
  Group scope is unchanged.
- `removeStylePinResult` no-record path clears only the style layer. Its
  undo-record path captures the current variant staging for the token before
  restoring the BUG-011 snapshot and re-applies it afterwards, so a variant
  override added after the style apply survives Remove.
- `tokenFields` derives `scope` from the row's own staged/effective layer
  instead of the global per-token scope hint, so other drawings still report
  `style` while the overridden drawing reports `drawing`.
- The bottom **Defined for the `<style>` style** card is still computed from
  `engine.styleMappingsOf(groupId, selectedStyle)` outside the drawing /
  apply-scope editor, so it lists rules regardless of current drawing/scope;
  Change/Remove wiring and BUG-011 remove-undo are unchanged.

## Acceptance

- [x] Drawing-scope single-shape and whole-drawing color/opacity applies keep
      staged style pins/unsets and group pins/unsets; card + stylePin op stay.
- [x] Same-token and different-token/role cases, staged and on-disk style
      rules, and save/reload round trip covered.
- [x] Style-scope normalization/revert/remove-undo and group-scope behavior
      unchanged.
- [x] Remove undo preserves a later variant override.
- [x] UI bottom card independent of drawing/applyScope; Change/Remove intact.
- [x] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [x] Release v0.63.7 committed, tagged, pushed with main to origin.

## What changed

| Path | Change |
| --- | --- |
| `lib/workbench/engine.ts` | per-layer `clearVariantStagedPin`/`clearStyleStagedPin` + `reconcilePinScope`; `stageScopedToken` drawing keeps style/group, style clears own layer + redundant variant pins, group unchanged; `addPlaceholder` drawing clears only its variant row; `addPlaceholderAtStyle` clears own style + in-style staged variant rows; `removeStylePinResult` no-record clears only style; undo-record path captures/re-applies later variant staging (`captureVariantTokenStaging`/`reapplyVariantTokenStaging`); `tokenFields` per-row layer scope |
| `tests/workbench.mjs` | BUG-014 cases: single shape same/different token and same role, whole-drawing color, drawing/whole-drawing opacity, staged style unset, staged group pin/unset, on-disk + staged style rule, save/reload round trip, Remove undo with later same/different-token variant override |
| `tests/workbench-fixtures.mjs` | new `drawing-scope-style-pins` fixture (31 fixtures total) |
| `tests/app-contract.test.mjs` | pins per-layer helpers/call sites, later-variant undo preservation, per-row scope, and the style card outside the apply-scope editor |
| `README.md`, `CHANGELOG.md` | v0.63.7 behavior, fixture count/list and release notes |

## Evidence

Baseline: `main` at `2b42e28` (clean, after `v0.63.6`), worktree
`.worktrees/BUG-014/`, branch `ticket/BUG-014-drawing-scope-preserves-style-pins`.

| Claim | Command | Observed |
| --- | --- | --- |
| worktree + branch | `bash scripts/worktree-guard.sh check-clean && bash scripts/worktree-guard.sh create BUG-014 drawing-scope-preserves-style-pins` | exit 0; `worktree=.worktrees/BUG-014/`; `branch=ticket/BUG-014-drawing-scope-preserves-style-pins` |
| planning commit | `git show --stat --oneline 9d17050` | 2 files: `tickets/BUG-014-drawing-scope-preserves-style-pins/ticket.md` + `tickets/INDEX.md`; 75 insertions |
| implementation commit | `git show --stat --oneline 343baa3` | 6 files changed, 976 insertions(+), 40 deletions(-) |
| workbench suite | `node tests/workbench.mjs` | exit 0; all existing BUG-007/011 and REQ-026/029/030/031 cases still `ok`; new drawing-scope style-preservation and Remove-undo cases `ok`; final `workbench new-icon/style/persistence cases agree` |
| fixtures | `node tests/workbench-fixtures.mjs` | exit 0; `fixture drawing-scope-style-pins: PASS (drawing-scope color/opacity overrides keep staged/on-disk style and group layers; stylePin stays in the plan; variant wins that drawing only; save/reload and Remove undo preserve both layers)`; `31 / 31 PASS` |
| conformance | `CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts node --test tests/app-contract.test.mjs` | exit 0; `tests 24`, `pass 24`, `fail 0` |
| local gates | `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` | `GATES_EXIT=0`; all unit suites pass; `31 / 31 PASS`; conformance `tests 24 / pass 24 / fail 0`; drift `all checks passed`; bundle `OK: build/ags-icme.js (3449244 bytes)`; typecheck `OK: 0 errors in the ags-icme tree`; `live-corpus: PASS` |
| release | `git rev-parse v0.63.7` / `git rev-parse v0.63.7^{commit}` | tag object `1c8235eb9d319d7a29bb3be0d0b90114302b257a`; commit `343baa352573da981db0f436d2b05276f9b612da` |
| pushed | `git push origin main v0.63.7` / `git ls-remote origin refs/heads/main refs/tags/v0.63.7` | exit 0; main `2b42e28..343baa3`; tag `[new tag] v0.63.7`; remote main `343baa352573da981db0f436d2b05276f9b612da`, remote tag `1c8235eb9d319d7a29bb3be0d0b90114302b257a` |

## Deferred

- The `dotfiles-v3` composition pin bump (`icme: v0.63.7`), shipped
  templates/mappings and the live corpus were intentionally not edited here.
- Live GUI click-through (`make live-window`) was not run in this
  non-interactive environment; gates cover typecheck, bundle, units, fixtures,
  conformance, drift and live-corpus, and source-contract assertions pin the
  per-layer staging helpers, the card placement and the Remove-undo merge.
