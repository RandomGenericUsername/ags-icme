---
id: BUG-014
title: "Editing a single drawing at This drawing scope wipes staged style color rules"
kind: bug
status: in-progress
lane: direct
severity: high
tag: TBD
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-014/
branch: ticket/BUG-014-drawing-scope-preserves-style-pins
repro: "In the Colors editor define a style color rule (Defined for the <style> style card), then apply a color/opacity to a single drawing at This drawing scope (single shape or Select whole drawing) for the same token; or run the engine cases in tests/workbench.mjs (drawing-scope preserves style pins)."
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
entry and the `stylePin` op disappeared from the save plan.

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

Pending implementation.

## Acceptance

- [ ] Drawing-scope single-shape and whole-drawing color/opacity applies keep
      staged style pins/unsets and group pins/unsets; card + stylePin op stay.
- [ ] Same-token and different-token/role cases, staged and on-disk style
      rules, and save/reload round trip covered.
- [ ] Style-scope normalization/revert/remove-undo and group-scope behavior
      unchanged.
- [ ] Remove undo preserves a later variant override.
- [ ] UI bottom card independent of drawing/applyScope; Change/Remove intact.
- [ ] `AGS_PLATFORM_DEV=/home/inumaki/Development/dotfiles/ags-platform CONTRACTS_ROOT=/home/inumaki/Development/dotfiles/contracts make gates` passes.
- [ ] Release v0.63.7 committed, tagged, pushed with main to origin.
