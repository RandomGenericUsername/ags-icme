---
id: BUG-011
title: "Removing a style color rule leaves the drawing colorless instead of restoring its previous color"
kind: bug
status: in-progress
lane: direct
severity: high
tag: v0.63.4
links:
  openspec: none
  bmad: none
worktree: .worktrees/BUG-011/
branch: ticket/BUG-011-style-remove-undo
repro: "node tests/workbench.mjs (the remove-style-undo cases) and tests/workbench-fixtures.mjs fixture style-remove-undo; in the live editor apply a color at style scope (All drawings in the <style> style) then click Remove on that row in Defined for the <style> style."
observed: "Style apply normalizes every drawing's shape placeholder to the shared token and deletes the old variant pins; Remove only stages stylePinUnset for style_mappings[style][token], so with the rule gone the shared token has no mapping anywhere and the shape renders computed/colorless (preview hatched) instead of the color it had before the style apply."
expected: "Remove undoes the style apply for that style color rule: the affected shapes in every drawing of the style return to the exact color/token/literal/per-row variant pins they had before the rule was applied, the style rule is gone, unrelated staged edits made after the apply survive, repeated apply-change then Remove restores the original pre-rule state, opacity style rules undo the same way, and a saved rule with no undo record and no lower fallback is refused with a clear inline error instead of corrupting the drawing."
---

# Removing a style color rule leaves the drawing colorless

## Repro

- Engine: `node tests/workbench.mjs` (the `remove-style-undo` cases) and
  `node tests/workbench-fixtures.mjs` (fixture `style-remove-undo`).
- Live: open the Colors editor, choose **All drawings in the `<style>` style**,
  click a color, then click **Remove** on the new row under **Defined for the
  `<style>` style**.

## Observed

`addPlaceholderAtStyle` normalizes every drawing of the style to one shared
token and deletes the previous per-drawing variant pins (`oldTokens` plus the
redundant `ctx.token` pins). `removeStylePin` only stages `stylePinUnset` for
`style_mappings[style][token]`. With the style rule removed, the shared token
has no mapping on the style, group or defaults, so the placeholder is
unresolved and the preview paints the hatched computed/colorless marker.

## Expected

- Remove is the inverse of the style apply for that rule: restore the affected
  shapes' prior paint/opacity attributes (placeholder token or literal), the
  deleted variant pins, and the prior style pin state; no dangling token or
  leftover placeholder rewrite in the save plan.
- Unrelated staged edits made after the apply (another shape or another style
  rule) survive Remove; repeated style apply changes on the same token keep the
  original pre-rule undo record so Remove returns to the pre-rule colors.
- Opacity style applies undo the same way (attribute restored, shadow tokens
  and pins restored, style rule removed).
- A rule with no in-session undo record (loaded from disk/session restarted/
  saved earlier) never corrupts the drawing: plain unset when the token has a
  lower fallback mapping, otherwise refuse with a clear inline message.
- UI shows the restored preview/shapes list and reports the removal in the
  status line; refusals stay in fixed-size inline/toast slots (BUG-010
  geometry) with no native popups.

## Fix notes

Pending implementation.
